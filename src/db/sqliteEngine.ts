import initSqlJs, { Database, SqlValue } from 'sql.js';
import { SQLITE_MIGRATIONS } from './migrations';

const IDB_NAME = 'BazarPOS_SQLite_DB';
const IDB_STORE = 'sqlite_files';
const IDB_KEY = 'main.sqlite';
const DEVICE_META_KEY = 'device_identity';

let sqlInstance: Database | null = null;
let initPromise: Promise<Database> | null = null;

// In-memory storage fallback when running automated tests outside browser/IndexedDB
let memoryBytes: Uint8Array | null = null;
let memoryDeviceId: string | null = null;

export const POS_SCHEMA_TABLES = new Set([
  'shops',
  'devices',
  'users',
  'categories',
  'products',
  'product_variants',
  'product_unit_conversions',
  'product_batches',
  'stock_ledger',
  'customers',
  'customer_payments',
  'suppliers',
  'sales',
  'sale_items',
  'purchases',
  'purchase_items',
  'returns',
  'return_items',
  'expenses',
]);

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readDbBytesFromIDB(): Promise<Uint8Array | null> {
  if (!hasIndexedDb()) {
    return memoryBytes;
  }
  const idb = await openIndexedDb();
  const idbBytes = await new Promise<Uint8Array | null>((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const req = store.get(IDB_KEY);
    req.onsuccess = () => {
      const val = req.result;
      if (val instanceof Uint8Array) resolve(val);
      else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
      else resolve(null);
    };
    req.onerror = () => reject(req.error);
  });
  if (idbBytes) return idbBytes;

  // On Electron Windows, recover from native %APPDATA%/BazarPOS/bazarpos-main.sqlite if IndexedDB was cleared
  if (typeof window !== 'undefined') {
    const win = window as unknown as {
      electronPOS?: { readBackupBytes?: () => Promise<Uint8Array | number[] | null> };
    };
    if (win.electronPOS?.readBackupBytes) {
      try {
        const diskBytes = await win.electronPOS.readBackupBytes();
        if (diskBytes && diskBytes.length > 0) {
          return diskBytes instanceof Uint8Array ? diskBytes : new Uint8Array(diskBytes);
        }
      } catch {
        // Ignore non-fatal disk recovery fallback
      }
    }
  }
  return null;
}

async function writeDbBytesToIDB(bytes: Uint8Array): Promise<void> {
  if (!hasIndexedDb()) {
    memoryBytes = new Uint8Array(bytes);
    return;
  }
  const idb = await openIndexedDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const req = store.put(bytes, IDB_KEY);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getOrCreateDeviceId(): Promise<string> {
  if (!hasIndexedDb()) {
    if (!memoryDeviceId) memoryDeviceId = crypto.randomUUID();
    return memoryDeviceId;
  }
  const idb = await openIndexedDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const req = store.get(DEVICE_META_KEY);
    req.onsuccess = () => {
      if (typeof req.result === 'string' && req.result.length > 0) {
        resolve(req.result);
      } else {
        const newId = crypto.randomUUID();
        store.put(newId, DEVICE_META_KEY);
        resolve(newId);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

export function detectRuntimePlatform(): 'windows' | 'android' | 'web' {
  if (typeof window !== 'undefined' && (window as unknown as Record<string, unknown>).electronPOS) {
    return 'windows';
  }
  if (typeof window !== 'undefined' && (window as unknown as Record<string, unknown>).Capacitor) {
    return 'android';
  }
  return 'web';
}

function getSqlJsConfig() {
  if (typeof window === 'undefined') {
    return {
      locateFile: (file: string) => `${process.cwd()}/public/${file}`,
    };
  }
  return {
    locateFile: () => '/sql-wasm.wasm',
  };
}

export async function getSQLiteDb(): Promise<Database> {
  if (sqlInstance) return sqlInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const SQL = await initSqlJs(getSqlJsConfig());

    const existingBytes = await readDbBytesFromIDB();
    const db = existingBytes ? new SQL.Database(existingBytes) : new SQL.Database();
    db.run('PRAGMA foreign_keys = OFF;');
    runMigrations(db);
    sqlInstance = db;
    await persistDb();
    return db;
  })();

  return initPromise;
}

export function resetSQLiteEngineForTests(clearPersistedMemory = true): void {
  if (sqlInstance) {
    sqlInstance.close();
    sqlInstance = null;
  }
  initPromise = null;
  if (clearPersistedMemory) {
    memoryBytes = null;
    memoryDeviceId = null;
  }
}

function runMigrations(db: Database): void {
  db.run(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );`);

  const appliedStmt = db.prepare('SELECT version FROM schema_migrations');
  const applied = new Set<number>();
  while (appliedStmt.step()) {
    const row = appliedStmt.getAsObject() as { version: number };
    applied.add(row.version);
  }
  appliedStmt.free();

  const now = new Date().toISOString();
  for (const mig of SQLITE_MIGRATIONS) {
    if (!applied.has(mig.version)) {
      db.run('BEGIN TRANSACTION;');
      try {
        for (const sql of mig.statements) {
          db.run(sql);
        }
        const ins = db.prepare(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
        );
        ins.run([mig.version, mig.name, now]);
        ins.free();
        db.run('COMMIT;');
      } catch (err) {
        db.run('ROLLBACK;');
        throw err;
      }
    }
  }
}

export async function persistDb(): Promise<void> {
  if (!sqlInstance) return;
  const exported = sqlInstance.export();
  await writeDbBytesToIDB(exported);

  if (typeof window !== 'undefined') {
    // If Electron IPC is available, also mirror binary SQLite file to Windows AppData path
    const win = window as unknown as {
      electronPOS?: { saveBackupBytes?: (bytes: Uint8Array) => Promise<void> };
    };
    if (win.electronPOS?.saveBackupBytes) {
      try {
        await win.electronPOS.saveBackupBytes(exported);
      } catch {
        // Non-fatal mirror failure
      }
    }
  }
}

function assertValidSqlParams(sql: string, params: SqlValue[]): SqlValue[] {
  for (let i = 0; i < params.length; i++) {
    if (params[i] === undefined) {
      throw new Error(`Undefined SQL bind parameter at index ${i} for query: ${sql.slice(0, 120)}`);
    }
  }
  return params;
}

export function queryAll<T = Record<string, unknown>>(
  db: Database,
  sql: string,
  params: SqlValue[] = []
): T[] {
  const safeParams = assertValidSqlParams(sql, params);
  const stmt = db.prepare(sql);
  try {
    stmt.bind(safeParams);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as T);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

export function queryOne<T = Record<string, unknown>>(
  db: Database,
  sql: string,
  params: SqlValue[] = []
): T | null {
  const rows = queryAll<T>(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}

export function execSql(
  db: Database,
  sql: string,
  params: SqlValue[] = []
): void {
  const safeParams = assertValidSqlParams(sql, params);
  const stmt = db.prepare(sql);
  try {
    stmt.run(safeParams);
  } finally {
    stmt.free();
  }
}

export function getAllowedTableColumns(db: Database, table: string): Set<string> {
  if (!POS_SCHEMA_TABLES.has(table)) {
    throw new Error(`Unsupported or unauthorized table name: ${table}`);
  }
  const cols = queryAll<{ name: string }>(db, `PRAGMA table_info("${table}")`);
  return new Set(cols.map((c) => c.name));
}

export function upsertWhitelistedRow(
  db: Database,
  table: string,
  row: Record<string, unknown>,
  mode: 'INSERT' | 'INSERT OR REPLACE' = 'INSERT OR REPLACE'
): void {
  const allowedCols = getAllowedTableColumns(db, table);
  const cols = Object.keys(row).filter((col) => allowedCols.has(col));
  if (cols.length === 0) {
    throw new Error(`No valid schema columns provided for table ${table}`);
  }
  const quotedCols = cols.map((c) => `"${c}"`).join(',');
  const placeholders = cols.map(() => '?').join(',');
  const vals: SqlValue[] = cols.map((c) => {
    const v = row[c];
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'string' || typeof v === 'number') return v;
    return JSON.stringify(v);
  });
  execSql(db, `${mode} INTO "${table}" (${quotedCols}) VALUES (${placeholders})`, vals);
}

export async function exportSqliteBinary(): Promise<Uint8Array> {
  const db = await getSQLiteDb();
  return db.export();
}

const SHOP_BACKUP_TABLES = [
  'users',
  'categories',
  'products',
  'product_variants',
  'product_unit_conversions',
  'product_batches',
  'stock_ledger',
  'customers',
  'customer_payments',
  'suppliers',
  'sales',
  'sale_items',
  'purchases',
  'purchase_items',
  'returns',
  'return_items',
  'expenses',
] as const;

export async function exportShopSqliteBinary(shopId: string): Promise<Uint8Array> {
  const mainDb = await getSQLiteDb();
  const SQL = await initSqlJs(getSqlJsConfig());
  const isolatedDb = new SQL.Database();
  try {
    isolatedDb.run('PRAGMA foreign_keys = OFF;');
    runMigrations(isolatedDb);

    const shopRows = queryAll<Record<string, unknown>>(mainDb, 'SELECT * FROM shops WHERE id = ?', [shopId]);
    if (shopRows.length === 0) {
      throw new Error('Active shop record not found.');
    }
    isolatedDb.run('BEGIN TRANSACTION;');
    try {
      for (const s of shopRows) {
        upsertWhitelistedRow(isolatedDb, 'shops', s, 'INSERT');
      }
      for (const table of SHOP_BACKUP_TABLES) {
        const rows = queryAll<Record<string, unknown>>(mainDb, `SELECT * FROM "${table}" WHERE shop_id = ?`, [shopId]);
        for (const row of rows) {
          upsertWhitelistedRow(isolatedDb, table, row, 'INSERT');
        }
      }
      isolatedDb.run('COMMIT;');
    } catch (err) {
      isolatedDb.run('ROLLBACK;');
      throw err;
    }
    return isolatedDb.export();
  } finally {
    isolatedDb.close();
  }
}

export async function importSqliteBinary(bytes: Uint8Array): Promise<void> {
  const SQL = await initSqlJs(getSqlJsConfig());
  const testDb = new SQL.Database(bytes);
  // Validate that this is a genuine BazarPOS SQLite database
  const check = queryOne<{ name: string }>(
    testDb,
    "SELECT name FROM sqlite_master WHERE type='table' AND name='products'"
  );
  if (!check) {
    testDb.close();
    throw new Error('Invalid SQLite database file: missing POS schema tables.');
  }
  runMigrations(testDb);
  if (sqlInstance) {
    sqlInstance.close();
  }
  sqlInstance = testDb;
  await persistDb();
}

export async function importShopSqliteBinary(bytes: Uint8Array, activeShopId: string): Promise<void> {
  const SQL = await initSqlJs(getSqlJsConfig());
  const incomingDb = new SQL.Database(bytes);
  try {
    const check = queryOne<{ name: string }>(
      incomingDb,
      "SELECT name FROM sqlite_master WHERE type='table' AND name='products'"
    );
    const shopsCheck = queryOne<{ name: string }>(
      incomingDb,
      "SELECT name FROM sqlite_master WHERE type='table' AND name='shops'"
    );
    if (!check || !shopsCheck) {
      throw new Error('Invalid SQLite backup file: missing POS schema tables.');
    }
    runMigrations(incomingDb);

    const backupShops = queryAll<Record<string, unknown>>(incomingDb, 'SELECT * FROM shops');
    if (backupShops.length !== 1 || backupShops[0].id !== activeShopId) {
      throw new Error('Access denied: this backup belongs to a different shop and cannot be restored here.');
    }

    const mainDb = await getSQLiteDb();
    mainDb.run('BEGIN TRANSACTION;');
    try {
      execSql(mainDb, 'DELETE FROM shops WHERE id = ?', [activeShopId]);
      upsertWhitelistedRow(mainDb, 'shops', backupShops[0], 'INSERT');

      for (const table of SHOP_BACKUP_TABLES) {
        execSql(mainDb, `DELETE FROM "${table}" WHERE shop_id = ?`, [activeShopId]);
        const rows = queryAll<Record<string, unknown>>(
          incomingDb,
          `SELECT * FROM "${table}" WHERE shop_id = ?`,
          [activeShopId]
        );
        for (const row of rows) {
          upsertWhitelistedRow(mainDb, table, { ...row, shop_id: activeShopId }, 'INSERT');
        }
      }
      mainDb.run('COMMIT;');
    } catch (err) {
      mainDb.run('ROLLBACK;');
      throw err;
    }
    await persistDb();
  } finally {
    incomingDb.close();
  }
}
