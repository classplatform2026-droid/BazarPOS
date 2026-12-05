import { SyncQueueItem } from '../types/pos';
import {
  execSql,
  getOrCreateDeviceId,
  getSQLiteDb,
  persistDb,
  POS_SCHEMA_TABLES,
  queryAll,
  queryOne,
  upsertWhitelistedRow,
} from '../db/sqliteEngine';
import { getActiveShopId, getShopSettings } from '../db/posRepository';
import { getSupabaseClient } from './supabaseClient';

export interface SyncRunResult {
  pushed: number;
  failed: number;
  pulled: number;
  conflicts: number;
  message: string;
}

export interface SyncQueryBuilder {
  upsert: (
    values: Record<string, unknown> | Record<string, unknown>[],
    options?: { onConflict?: string; ignoreDuplicates?: boolean }
  ) => Promise<{ error: { message: string } | null }>;
  update: (values: Record<string, unknown>) => {
    eq: (col: string, val: unknown) => {
      eq: (col2: string, val2: unknown) => Promise<{ error: { message: string } | null }>;
    };
  };
  select: (columns?: string) => {
    eq: (col: string, val: unknown) => {
      maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
      gt: (
        col2: string,
        val2: unknown
      ) => {
        order: (
          col3: string,
          opts: { ascending: boolean }
        ) => {
          limit: (n: number) => Promise<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>;
        };
      };
    };
  };
}

export interface SyncTransportClient {
  from: (table: string) => SyncQueryBuilder;
}

let simulatedOffline = false;
let syncInProgress = false;
const listeners = new Set<() => void>();

export function setSimulatedOffline(val: boolean): void {
  simulatedOffline = val;
  notifySyncListeners();
}

export function isDeviceOnline(): boolean {
  if (simulatedOffline) return false;
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

export function isSimulatedOffline(): boolean {
  return simulatedOffline;
}

export function subscribeSyncUpdates(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function notifySyncListeners(): void {
  for (const cb of listeners) cb();
}

interface PullSpec {
  table: string;
  cursorCol: 'updated_at' | 'created_at';
  filterById?: boolean;
  childTable?: { table: string; fkCol: string };
  localSyncStatusTable?: boolean;
}

const PULL_SPECS: PullSpec[] = [
  { table: 'shops', cursorCol: 'updated_at', filterById: true },
  { table: 'users', cursorCol: 'updated_at' },
  { table: 'categories', cursorCol: 'updated_at' },
  { table: 'products', cursorCol: 'updated_at' },
  { table: 'product_variants', cursorCol: 'updated_at' },
  { table: 'product_unit_conversions', cursorCol: 'updated_at' },
  { table: 'product_batches', cursorCol: 'updated_at' },
  { table: 'stock_ledger', cursorCol: 'created_at' },
  { table: 'customers', cursorCol: 'updated_at' },
  { table: 'customer_payments', cursorCol: 'created_at' },
  { table: 'suppliers', cursorCol: 'updated_at' },
  { table: 'sales', cursorCol: 'updated_at', childTable: { table: 'sale_items', fkCol: 'sale_id' }, localSyncStatusTable: true },
  {
    table: 'purchases',
    cursorCol: 'updated_at',
    childTable: { table: 'purchase_items', fkCol: 'purchase_id' },
    localSyncStatusTable: true,
  },
  {
    table: 'returns',
    cursorCol: 'created_at',
    childTable: { table: 'return_items', fkCol: 'return_id' },
    localSyncStatusTable: true,
  },
  { table: 'expenses', cursorCol: 'updated_at', localSyncStatusTable: true },
];

const TABLES_WITH_SYNC_STATUS = new Set(['sales', 'purchases', 'returns', 'expenses']);
const APPEND_ONLY_LEDGER_TABLES = new Set(['stock_ledger', 'customer_payments']);

function stripLocalOnlyColumns(payload: Record<string, unknown>): Record<string, unknown> {
  const { sync_status: _localOnly, ...clean } = payload;
  void _localOnly;
  return clean;
}

export async function runBidirectionalSync(
  batchSize = 25,
  overrideClient?: SyncTransportClient
): Promise<SyncRunResult> {
  if (!getActiveShopId()) {
    return { pushed: 0, failed: 0, pulled: 0, conflicts: 0, message: 'Sign in to sync your shop' };
  }
  if (syncInProgress) {
    return { pushed: 0, failed: 0, pulled: 0, conflicts: 0, message: 'Sync already in progress' };
  }
  if (!isDeviceOnline()) {
    return {
      pushed: 0,
      failed: 0,
      pulled: 0,
      conflicts: 0,
      message: 'Offline mode — transactions queued locally in SQLite',
    };
  }

  const supabase = overrideClient || ((await getSupabaseClient()) as unknown as SyncTransportClient | null);
  if (!supabase) {
    return {
      pushed: 0,
      failed: 0,
      pulled: 0,
      conflicts: 0,
      message: 'Cloud credentials not configured — operating in local-only SQLite mode',
    };
  }

  syncInProgress = true;
  notifySyncListeners();

  let pushed = 0;
  let failed = 0;
  let pulled = 0;
  let conflicts = 0;

  try {
    const db = await getSQLiteDb();
    const shop = await getShopSettings();
    const deviceId = await getOrCreateDeviceId();
    const now = new Date().toISOString();

    // 1. BATCH PUSH from sync_queue (strictly scoped to active shop)
    const pendingItems = queryAll<SyncQueueItem>(
      db,
      `SELECT * FROM sync_queue WHERE shop_id = ? AND status IN ('pending', 'failed') AND retry_count < 5
       ORDER BY created_at ASC LIMIT ?`,
      [shop.id, batchSize]
    );

    for (const item of pendingItems) {
      if (item.shop_id !== shop.id || !POS_SCHEMA_TABLES.has(item.entity_table)) {
        execSql(
          db,
          "UPDATE sync_queue SET status = 'failed', last_error = 'Unauthorized table or shop mismatch', updated_at = ? WHERE id = ? AND shop_id = ?",
          [now, item.id, item.shop_id]
        );
        failed++;
        continue;
      }

      execSql(db, "UPDATE sync_queue SET status = 'syncing', updated_at = ? WHERE id = ?", [now, item.id]);
      notifySyncListeners();

      try {
        const rawPayload = JSON.parse(item.payload_json) as Record<string, unknown>;
        const payload = stripLocalOnlyColumns(rawPayload);
        const payloadShopId = item.entity_table === 'shops' ? payload.id : payload.shop_id;
        if (payloadShopId && payloadShopId !== shop.id) {
          throw new Error('Cross-shop sync payload blocked.');
        }

        if (item.entity_table === 'sales') {
          const { items: saleItems, ...saleHeader } = payload;
          const { error: saleErr } = await supabase
            .from('sales')
            .upsert(saleHeader, { onConflict: item.operation === 'INSERT' ? 'idempotency_key' : 'id', ignoreDuplicates: item.operation === 'INSERT' });
          if (saleErr) throw new Error(saleErr.message);

          if (Array.isArray(saleItems) && saleItems.length > 0) {
            const { error: itemErr } = await supabase
              .from('sale_items')
              .upsert(saleItems as Record<string, unknown>[], { onConflict: 'id', ignoreDuplicates: true });
            if (itemErr) throw new Error(itemErr.message);
          }
          execSql(db, "UPDATE sales SET sync_status = 'synced' WHERE id = ? AND shop_id = ?", [item.entity_id, shop.id]);
        } else if (item.entity_table === 'purchases') {
          const { items: purchaseItems, ...purchaseHeader } = payload;
          const { error } = await supabase
            .from('purchases')
            .upsert(purchaseHeader, { onConflict: 'idempotency_key', ignoreDuplicates: true });
          if (error) throw new Error(error.message);

          if (Array.isArray(purchaseItems) && purchaseItems.length > 0) {
            const { error: piErr } = await supabase
              .from('purchase_items')
              .upsert(purchaseItems as Record<string, unknown>[], { onConflict: 'id', ignoreDuplicates: true });
            if (piErr) throw new Error(piErr.message);
          }
          execSql(db, "UPDATE purchases SET sync_status = 'synced' WHERE id = ? AND shop_id = ?", [item.entity_id, shop.id]);
        } else if (item.entity_table === 'returns') {
          const { items: returnItems, ...returnHeader } = payload;
          const { error } = await supabase
            .from('returns')
            .upsert(returnHeader, { onConflict: 'idempotency_key', ignoreDuplicates: true });
          if (error) throw new Error(error.message);

          if (Array.isArray(returnItems) && returnItems.length > 0) {
            const { error: riErr } = await supabase
              .from('return_items')
              .upsert(returnItems as Record<string, unknown>[], { onConflict: 'id', ignoreDuplicates: true });
            if (riErr) throw new Error(riErr.message);
          }
          execSql(db, "UPDATE returns SET sync_status = 'synced' WHERE id = ? AND shop_id = ?", [item.entity_id, shop.id]);
        } else if (item.entity_table === 'expenses') {
          const { error } = await supabase
            .from('expenses')
            .upsert(payload, { onConflict: 'idempotency_key', ignoreDuplicates: true });
          if (error) throw new Error(error.message);
          execSql(db, "UPDATE expenses SET sync_status = 'synced' WHERE id = ? AND shop_id = ?", [item.entity_id, shop.id]);
        } else if (APPEND_ONLY_LEDGER_TABLES.has(item.entity_table)) {
          const { error } = await supabase
            .from(item.entity_table)
            .upsert(payload, { onConflict: 'id', ignoreDuplicates: true });
          if (error) throw new Error(error.message);
        } else if (item.operation === 'DELETE') {
          const { error } = await supabase
            .from(item.entity_table)
            .update({ deleted_at: now, updated_at: now })
            .eq('id', item.entity_id)
            .eq('shop_id', shop.id);
          if (error) throw new Error(error.message);
        } else {
          // Conflict check on mutable master tables
          if (item.operation === 'UPDATE' && typeof payload.updated_at === 'string') {
            const { data: remoteRow } = await supabase
              .from(item.entity_table)
              .select('*')
              .eq('id', item.entity_id)
              .maybeSingle();

            if (remoteRow) {
              const remoteShop = item.entity_table === 'shops' ? remoteRow.id : remoteRow.shop_id;
              if (remoteShop && remoteShop !== shop.id) {
                throw new Error('Cross-shop remote record blocked.');
              }
            }

            if (
              remoteRow &&
              typeof remoteRow.updated_at === 'string' &&
              remoteRow.updated_at > payload.updated_at
            ) {
              conflicts++;
              execSql(
                db,
                `INSERT INTO sync_conflicts (
                  id, shop_id, entity_table, entity_id, local_payload, remote_payload,
                  conflict_reason, resolution, resolved_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?)`,
                [
                  crypto.randomUUID(),
                  shop.id,
                  item.entity_table,
                  item.entity_id,
                  item.payload_json,
                  JSON.stringify(remoteRow),
                  'Remote record modified more recently than local offline edit',
                  now,
                ]
              );
              execSql(
                db,
                "UPDATE sync_queue SET status = 'failed', last_error = 'Conflict detected', updated_at = ? WHERE id = ?",
                [now, item.id]
              );
              failed++;
              continue;
            }
          }

          const { error } = await supabase.from(item.entity_table).upsert(payload, { onConflict: 'id' });
          if (error) throw new Error(error.message);
        }

        execSql(db, "UPDATE sync_queue SET status = 'synced', last_error = NULL, updated_at = ? WHERE id = ?", [
          now,
          item.id,
        ]);
        pushed++;
      } catch (err) {
        failed++;
        const msg = err instanceof Error ? err.message : 'Network or RLS sync failure';
        execSql(
          db,
          "UPDATE sync_queue SET status = 'failed', retry_count = retry_count + 1, last_error = ?, updated_at = ? WHERE id = ?",
          [msg, now, item.id]
        );
      }
    }

    // 2. INCREMENTAL PULL using per-shop sync_checkpoints
    for (const spec of PULL_SPECS) {
      const cp = queryOne<{ last_pulled_at: string }>(
        db,
        'SELECT last_pulled_at FROM sync_checkpoints WHERE shop_id = ? AND table_name = ?',
        [shop.id, spec.table]
      );
      const since = cp?.last_pulled_at || '1970-01-01T00:00:00.000Z';

      const { data: remoteRows, error: pullErr } = await supabase
        .from(spec.table)
        .select('*')
        .eq(spec.filterById ? 'id' : 'shop_id', shop.id)
        .gt(spec.cursorCol, since)
        .order(spec.cursorCol, { ascending: true })
        .limit(100);

      if (!pullErr && Array.isArray(remoteRows) && remoteRows.length > 0) {
        let maxCursor = since;
        for (const r of remoteRows) {
          const remoteId = String(r.id || '');
          const remoteRowShopId = spec.filterById ? r.id : r.shop_id;
          if (!remoteId || remoteRowShopId !== shop.id) continue;

          const pendingLocal = queryOne<{ id: string; payload_json: string }>(
            db,
            "SELECT id, payload_json FROM sync_queue WHERE shop_id = ? AND entity_table = ? AND entity_id = ? AND status IN ('pending','syncing')",
            [shop.id, spec.table, remoteId]
          );
          if (pendingLocal) {
            conflicts++;
            execSql(
              db,
              `INSERT INTO sync_conflicts (
                id, shop_id, entity_table, entity_id, local_payload, remote_payload,
                conflict_reason, resolution, resolved_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?)`,
              [
                crypto.randomUUID(),
                shop.id,
                spec.table,
                remoteId,
                pendingLocal.payload_json,
                JSON.stringify(r),
                'Pending local change collides with incoming cloud update',
                now,
              ]
            );
            continue;
          }

          const localRow: Record<string, unknown> = { ...r };
          if (spec.localSyncStatusTable) {
            localRow.sync_status = 'synced';
          }
          // Preserve device-local supabase_url / supabase_anon_key when pulling shop metadata
          if (spec.table === 'shops') {
            localRow.supabase_url = shop.supabase_url;
            localRow.supabase_anon_key = shop.supabase_anon_key;
          }

          upsertWhitelistedRow(db, spec.table, localRow, 'INSERT OR REPLACE');

          if (spec.childTable) {
            const { data: childRows } = await supabase
              .from(spec.childTable.table)
              .select('*')
              .eq(spec.childTable.fkCol, remoteId)
              .gt('id', '')
              .order('id', { ascending: true })
              .limit(200);
            if (Array.isArray(childRows)) {
              for (const child of childRows) {
                if (child.shop_id === shop.id) {
                  upsertWhitelistedRow(db, spec.childTable.table, child, 'INSERT OR REPLACE');
                }
              }
            }
          }

          pulled++;
          const cursorVal = r[spec.cursorCol];
          if (typeof cursorVal === 'string' && cursorVal > maxCursor) {
            maxCursor = cursorVal;
          }
        }
        execSql(
          db,
          'INSERT OR REPLACE INTO sync_checkpoints (shop_id, table_name, last_pulled_at, last_cursor) VALUES (?, ?, ?, NULL)',
          [shop.id, spec.table, maxCursor]
        );
      }
    }

    execSql(db, 'UPDATE devices SET last_sync_at = ? WHERE shop_id = ?', [now, shop.id]);
    await persistDb();

    return {
      pushed,
      failed,
      pulled,
      conflicts,
      message: `Sync complete: ${pushed} pushed, ${pulled} pulled${failed ? `, ${failed} failed` : ''}`,
    };
  } finally {
    syncInProgress = false;
    notifySyncListeners();
  }
}

export async function retryFailedSyncItems(overrideClient?: SyncTransportClient): Promise<SyncRunResult> {
  const activeShop = getActiveShopId();
  if (!activeShop) {
    return { pushed: 0, failed: 0, pulled: 0, conflicts: 0, message: 'Sign in to sync your shop' };
  }
  const db = await getSQLiteDb();
  const now = new Date().toISOString();
  execSql(
    db,
    "UPDATE sync_queue SET status = 'pending', retry_count = 0, updated_at = ? WHERE shop_id = ? AND status = 'failed'",
    [now, activeShop]
  );
  await persistDb();
  return runBidirectionalSync(25, overrideClient);
}

export async function resolveConflict(
  conflictId: string,
  choice: 'kept_local' | 'accepted_remote'
): Promise<void> {
  const activeShop = getActiveShopId();
  if (!activeShop) {
    throw new Error('Authentication required: sign in to resolve sync conflicts.');
  }
  const db = await getSQLiteDb();
  const now = new Date().toISOString();
  const conflict = queryOne<{
    id: string;
    shop_id: string;
    entity_table: string;
    entity_id: string;
    remote_payload: string;
  }>(db, 'SELECT * FROM sync_conflicts WHERE id = ? AND shop_id = ?', [conflictId, activeShop]);

  if (!conflict) return;
  if (!POS_SCHEMA_TABLES.has(conflict.entity_table)) {
    throw new Error(`Invalid entity table in conflict record: ${conflict.entity_table}`);
  }

  db.run('BEGIN TRANSACTION;');
  try {
    if (choice === 'accepted_remote') {
      const remote = JSON.parse(conflict.remote_payload) as Record<string, unknown>;
      const remoteShop = conflict.entity_table === 'shops' ? remote.id : remote.shop_id;
      if (remoteShop && remoteShop !== activeShop) {
        throw new Error('Access denied: conflict record belongs to another shop.');
      }
      const rowToWrite: Record<string, unknown> = { ...remote };
      if (TABLES_WITH_SYNC_STATUS.has(conflict.entity_table)) {
        rowToWrite.sync_status = 'synced';
      }
      upsertWhitelistedRow(db, conflict.entity_table, rowToWrite, 'INSERT OR REPLACE');
      execSql(
        db,
        "UPDATE sync_queue SET status = 'synced', last_error = NULL, updated_at = ? WHERE entity_id = ? AND shop_id = ?",
        [now, conflict.entity_id, activeShop]
      );
    } else {
      // Bump local updated_at so local supersedes remote timestamp on next push
      const queuedRows = queryAll<{ id: string; payload_json: string }>(
        db,
        'SELECT id, payload_json FROM sync_queue WHERE entity_id = ? AND entity_table = ? AND shop_id = ?',
        [conflict.entity_id, conflict.entity_table, activeShop]
      );
      for (const qr of queuedRows) {
        try {
          const parsed = JSON.parse(qr.payload_json) as Record<string, unknown>;
          if ('updated_at' in parsed) {
            parsed.updated_at = now;
          }
          execSql(
            db,
            "UPDATE sync_queue SET status = 'pending', retry_count = 0, last_error = NULL, payload_json = ?, updated_at = ? WHERE id = ? AND shop_id = ?",
            [JSON.stringify(parsed), now, qr.id, activeShop]
          );
        } catch {
          execSql(
            db,
            "UPDATE sync_queue SET status = 'pending', retry_count = 0, last_error = NULL, updated_at = ? WHERE id = ? AND shop_id = ?",
            [now, qr.id, activeShop]
          );
        }
      }
    }

    execSql(db, 'UPDATE sync_conflicts SET resolution = ?, resolved_at = ? WHERE id = ? AND shop_id = ?', [
      choice,
      now,
      conflictId,
      activeShop,
    ]);
    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
  await persistDb();
  notifySyncListeners();
}

export function startAutoSyncLoop(): () => void {
  const onOnline = () => {
    void runBidirectionalSync();
  };
  window.addEventListener('online', onOnline);
  const timer = window.setInterval(() => {
    if (isDeviceOnline()) {
      void runBidirectionalSync();
    }
  }, 45000);

  return () => {
    window.removeEventListener('online', onOnline);
    window.clearInterval(timer);
  };
}
