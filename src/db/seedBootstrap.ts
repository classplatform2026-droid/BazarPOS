import { Database } from 'sql.js';
import { execSql, getOrCreateDeviceId, detectRuntimePlatform, persistDb, queryOne } from './sqliteEngine';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 100000;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2$${iterations}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derived))}`;
}

export async function verifyPinHash(pin: string, storedHash: string): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  if (storedHash.startsWith('pbkdf2$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return { valid: false, needsUpgrade: false };
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10000 || !saltHex || !expectedHex) {
      return { valid: false, needsUpgrade: false };
    }
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(pin),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const saltBytes = hexToBytes(saltHex);
    const derived = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: saltBytes.buffer as ArrayBuffer, iterations, hash: 'SHA-256' },
      keyMaterial,
      256
    );
    return {
      valid: timingSafeEqual(bytesToHex(new Uint8Array(derived)), expectedHex),
      needsUpgrade: false,
    };
  }

  // Legacy SHA-256 fallback for existing databases
  const data = new TextEncoder().encode(`bazarpos-pin-salt:${pin}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const legacyHex = bytesToHex(new Uint8Array(hashBuffer));
  return { valid: timingSafeEqual(legacyHex, storedHash), needsUpgrade: true };
}

export async function bootstrapInitialShopIfEmpty(db: Database): Promise<void> {
  const existing = queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM shops');
  if (existing && existing.cnt > 0) {
    return;
  }

  const now = new Date().toISOString();
  const shopId = '11111111-1111-4111-8111-111111111111';
  const deviceId = await getOrCreateDeviceId();
  const platform = detectRuntimePlatform();

  const ownerPinHash = await hashPin('1234');
  const managerPinHash = await hashPin('2345');
  const cashierPinHash = await hashPin('0000');

  const ownerId = crypto.randomUUID();
  const managerId = crypto.randomUUID();
  const cashierId = crypto.randomUUID();

  const catRice = crypto.randomUUID();
  const catOil = crypto.randomUUID();
  const catDairy = crypto.randomUUID();
  const catSpices = crypto.randomUUID();
  const catSnacks = crypto.randomUUID();
  const catBeverages = crypto.randomUUID();

  const supACI = crypto.randomUUID();
  const supPran = crypto.randomUUID();

  const custWalkIn = crypto.randomUUID();
  const custRahim = crypto.randomUUID();
  const custKarim = crypto.randomUUID();

  const env = (import.meta as { env?: Record<string, string | undefined> }).env || {};

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO shops (id, name, name_bn, address, phone, currency, tax_rate, receipt_footer, thermal_width, language, supabase_url, supabase_anon_key, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        shopId,
        'Deshi Fresh Mart',
        'দেশি ফ্রেশ মার্ট',
        'House 42, Road 11, Dhanmondi, Dhaka-1209',
        '+880 1711-000111',
        'BDT',
        0,
        'ধন্যবাদ! আবার আসবেন / Thank you for shopping!',
        '80mm',
        'en',
        env.VITE_SUPABASE_URL || '',
        env.VITE_SUPABASE_ANON_KEY || '',
        now,
      ]
    );

    execSql(
      db,
      `INSERT INTO devices (id, shop_id, device_name, platform, last_sync_at, created_at)
       VALUES (?, ?, ?, ?, NULL, ?)`,
      [deviceId, shopId, `Terminal-${platform.toUpperCase()}`, platform, now]
    );

    const staff = [
      [ownerId, shopId, 'Tariqul Islam (Owner)', 'owner', 'owner', ownerPinHash, 'owner@deshifresh.bd'],
      [managerId, shopId, 'Nusrat Jahan (Manager)', 'manager', 'manager', managerPinHash, 'manager@deshifresh.bd'],
      [cashierId, shopId, 'Sajib Ahmed (Cashier)', 'cashier', 'cashier', cashierPinHash, 'cashier@deshifresh.bd'],
    ];
    for (const u of staff) {
      execSql(
        db,
        `INSERT INTO users (id, shop_id, full_name, username, role, pin_hash, email, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [...u, now, now]
      );
    }

    const categories = [
      [catRice, shopId, 'Rice & Grains', 'চাল ও ডাল', '#059669', 1],
      [catOil, shopId, 'Cooking Oil & Ghee', 'ভোজ্য তেল ও ঘি', '#D97706', 2],
      [catDairy, shopId, 'Dairy & Eggs', 'দুধ ও ডিম', '#0284C7', 3],
      [catSpices, shopId, 'Spices & Masala', 'মসলা ও লবণ', '#DC2626', 4],
      [catSnacks, shopId, 'Snacks & Bakery', 'বিস্কুট ও স্ন্যাকস', '#7C3AED', 5],
      [catBeverages, shopId, 'Tea & Beverages', 'চা ও পানীয়', '#0D9488', 6],
    ];
    for (const c of categories) {
      execSql(
        db,
        `INSERT INTO categories (id, shop_id, name, name_bn, color_hex, sort_order, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
        [...c, now]
      );
    }

    execSql(
      db,
      `INSERT INTO suppliers (id, shop_id, name, company, phone, address, current_payable, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [supACI, shopId, 'Kamal Hossain', 'ACI Consumer Brands', '+880 1819-223344', 'Tejgaon I/A, Dhaka', 14500, now]
    );
    execSql(
      db,
      `INSERT INTO suppliers (id, shop_id, name, company, phone, address, current_payable, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [supPran, shopId, 'Mehedi Hasan', 'PRAN-RFL Distribution', '+880 1911-556677', 'Badda, Dhaka', 6200, now]
    );

    execSql(
      db,
      `INSERT INTO customers (id, shop_id, name, phone, address, credit_limit, opening_due, current_due, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [custWalkIn, shopId, 'Walk-in Customer', '01700-000000', 'Local', 0, 0, 0, now]
    );
    execSql(
      db,
      `INSERT INTO customers (id, shop_id, name, phone, address, credit_limit, opening_due, current_due, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [custRahim, shopId, 'Md. Rahim Uddin', '01712-345678', 'Flat 3B, Satmasjid Road', 15000, 1250, 1250, now]
    );
    execSql(
      db,
      `INSERT INTO customers (id, shop_id, name, phone, address, credit_limit, opening_due, current_due, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [custKarim, shopId, 'Karim General Store (Wholesale)', '01815-998877', 'Rayerbazar Market', 50000, 4800, 4800, now]
    );

    const inDays = (days: number) => {
      const d = new Date();
      d.setDate(d.getDate() + days);
      return d.toISOString().slice(0, 10);
    };

    const catalog = [
      {
        cat: catRice,
        name: 'Miniket Premium Rice',
        name_bn: 'মিনিকেট প্রিমিয়াম চাল',
        sku: 'GR-RICE-01',
        barcode: '8941100100012',
        unit: 'kg',
        frac: 1,
        cost: 68,
        retail: 76,
        wholesale: 72,
        minWholesale: 25,
        threshold: 25,
        stock: 185.5,
        expiry: inDays(180),
        batch: 'BCH-MK-2601',
        sup: supACI,
        conversions: [{ from: 'gram', to: 'kg', mult: 0.001, override: null }, { from: 'box', to: 'kg', mult: 50, override: 3550 }],
      },
      {
        cat: catRice,
        name: 'Deshi Masoor Dal',
        name_bn: 'দেশি মসুর ডাল',
        sku: 'GR-DAL-02',
        barcode: '8941100100029',
        unit: 'kg',
        frac: 1,
        cost: 122,
        retail: 138,
        wholesale: 130,
        minWholesale: 10,
        threshold: 15,
        stock: 64.0,
        expiry: inDays(150),
        batch: 'BCH-DL-2602',
        sup: supACI,
        conversions: [{ from: 'gram', to: 'kg', mult: 0.001, override: null }],
      },
      {
        cat: catOil,
        name: 'Rupchanda Soybean Oil',
        name_bn: 'রূপচাঁদা সয়াবিন তেল',
        sku: 'GR-OIL-03',
        barcode: '8941100200033',
        unit: 'litre',
        frac: 1,
        cost: 156,
        retail: 168,
        wholesale: 162,
        minWholesale: 10,
        threshold: 12,
        stock: 48.0,
        expiry: inDays(210),
        batch: 'BCH-RP-2604',
        sup: supACI,
        conversions: [{ from: 'box', to: 'litre', mult: 5, override: 810 }],
      },
      {
        cat: catDairy,
        name: 'Aarong Fresh Milk (1L)',
        name_bn: 'আড়ং ফ্রেশ দুধ (১ লিটার)',
        sku: 'GR-MLK-04',
        barcode: '8941100300047',
        unit: 'litre',
        frac: 0,
        cost: 84,
        retail: 95,
        wholesale: 90,
        minWholesale: 12,
        threshold: 10,
        stock: 18,
        expiry: inDays(5), // Expiring soon alert!
        batch: 'BCH-MLK-091',
        sup: supPran,
        conversions: [],
      },
      {
        cat: catDairy,
        name: 'Farm Fresh Brown Eggs',
        name_bn: 'ফার্মের লাল ডিম',
        sku: 'GR-EGG-05',
        barcode: '8941100300054',
        unit: 'piece',
        frac: 0,
        cost: 11.5,
        retail: 13,
        wholesale: 12.25,
        minWholesale: 30,
        threshold: 60,
        stock: 240,
        expiry: inDays(14),
        batch: 'BCH-EGG-014',
        sup: supPran,
        conversions: [{ from: 'box', to: 'piece', mult: 30, override: 365 }],
      },
      {
        cat: catSpices,
        name: 'ACI Pure Salt (1kg)',
        name_bn: 'এসিআই পিওর লবণ (১ কেজি)',
        sku: 'GR-SLT-06',
        barcode: '8941100400068',
        unit: 'packet',
        frac: 0,
        cost: 34,
        retail: 42,
        wholesale: 38,
        minWholesale: 20,
        threshold: 15,
        stock: 9, // Low stock alert!
        expiry: inDays(365),
        batch: 'BCH-SLT-2601',
        sup: supACI,
        conversions: [],
      },
      {
        cat: catSpices,
        name: 'Radhuni Turmeric Powder 200g',
        name_bn: 'রাঁধুনি হলুদের গুঁড়া ২০০ গ্রাম',
        sku: 'GR-SPC-07',
        barcode: '8941100400075',
        unit: 'packet',
        frac: 0,
        cost: 68,
        retail: 82,
        wholesale: 75,
        minWholesale: 12,
        threshold: 10,
        stock: 36,
        expiry: inDays(240),
        batch: 'BCH-TUR-11',
        sup: supPran,
        conversions: [],
      },
      {
        cat: catSnacks,
        name: 'Olympic Energy Plus Biscuit',
        name_bn: 'অলিম্পিক এনার্জি প্লাস বিস্কুট',
        sku: 'GR-BSC-08',
        barcode: '8941100500089',
        unit: 'packet',
        frac: 0,
        cost: 16,
        retail: 20,
        wholesale: 18,
        minWholesale: 24,
        threshold: 20,
        stock: 72,
        expiry: inDays(120),
        batch: 'BCH-BSC-88',
        sup: supPran,
        conversions: [{ from: 'box', to: 'packet', mult: 24, override: 420 }],
      },
      {
        cat: catBeverages,
        name: 'Ispahani Mirzapore Tea 400g',
        name_bn: 'ইস্পাহানি মির্জাপুর চা ৪০০ গ্রাম',
        sku: 'GR-TEA-09',
        barcode: '8941100600093',
        unit: 'packet',
        frac: 0,
        cost: 190,
        retail: 225,
        wholesale: 208,
        minWholesale: 10,
        threshold: 8,
        stock: 6, // Low stock alert!
        expiry: inDays(290),
        batch: 'BCH-TEA-19',
        sup: supACI,
        conversions: [],
      },
      {
        cat: catSnacks,
        name: 'Fresh Refined Sugar',
        name_bn: 'ফ্রেশ পরিশোধিত চিনি',
        sku: 'GR-SUG-10',
        barcode: '8941100500102',
        unit: 'kg',
        frac: 1,
        cost: 126,
        retail: 138,
        wholesale: 132,
        minWholesale: 10,
        threshold: 15,
        stock: 42.5,
        expiry: inDays(300),
        batch: 'BCH-SUG-102',
        sup: supACI,
        conversions: [{ from: 'gram', to: 'kg', mult: 0.001, override: null }],
      },
    ];

    for (const item of catalog) {
      const prodId = crypto.randomUUID();
      const batchId = crypto.randomUUID();

      execSql(
        db,
        `INSERT INTO products (
          id, shop_id, category_id, name, name_bn, sku, barcode, base_unit,
          allow_fractional, cost_price, retail_price, wholesale_price, wholesale_min_qty,
          tax_rate, discount_percent, low_stock_threshold, has_variants, is_active,
          created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, 1, ?, ?, NULL)`,
        [
          prodId,
          shopId,
          item.cat,
          item.name,
          item.name_bn,
          item.sku,
          item.barcode,
          item.unit,
          item.frac,
          item.cost,
          item.retail,
          item.wholesale,
          item.minWholesale,
          item.threshold,
          now,
          now,
        ]
      );

      for (const conv of item.conversions) {
        execSql(
          db,
          `INSERT INTO product_unit_conversions (id, shop_id, product_id, from_unit, to_unit, multiplier, price_override)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [crypto.randomUUID(), shopId, prodId, conv.from, conv.to, conv.mult, conv.override]
        );
      }

      execSql(
        db,
        `INSERT INTO product_batches (
          id, shop_id, product_id, variant_id, batch_number, expiry_date,
          cost_price, initial_qty, remaining_qty, supplier_id, received_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [batchId, shopId, prodId, item.batch, item.expiry, item.cost, item.stock, item.stock, item.sup, now, now]
      );

      execSql(
        db,
        `INSERT INTO stock_ledger (
          id, shop_id, product_id, variant_id, batch_id, movement_type,
          qty_delta, unit, base_qty_delta, reference_type, reference_id,
          note, device_id, created_by, created_at
        ) VALUES (?, ?, ?, NULL, ?, 'opening', ?, ?, ?, 'opening', ?, 'Opening stock ledger initialization', ?, ?, ?)`,
        [
          crypto.randomUUID(),
          shopId,
          prodId,
          batchId,
          item.stock,
          item.unit,
          item.stock,
          prodId,
          deviceId,
          ownerId,
          now,
        ]
      );
    }

    db.run('COMMIT;');
    await persistDb();
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}
