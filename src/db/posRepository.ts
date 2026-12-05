import { Database } from 'sql.js';
import {
  Category,
  Customer,
  CustomerPayment,
  ExpenseRecord,
  PaymentMethod,
  PriceTier,
  Product,
  ProductBatch,
  ProductVariant,
  PurchaseRecord,
  ReturnRecord,
  SaleRecord,
  ShopSettings,
  StaffUser,
  StockLedgerEntry,
  Supplier,
  SyncConflict,
  SyncQueueItem,
  UnitConversion,
  UnitType,
  UserRole,
} from '../types/pos';
import {
  execSql,
  getOrCreateDeviceId,
  getSQLiteDb,
  persistDb,
  POS_SCHEMA_TABLES,
  queryAll,
  queryOne,
  upsertWhitelistedRow,
} from './sqliteEngine';
import { hashPin, verifyPinHash } from './seedBootstrap';

function enqueueSyncTx(
  db: Database,
  shopId: string,
  entityTable: string,
  entityId: string,
  operation: 'INSERT' | 'UPDATE' | 'DELETE',
  payload: Record<string, unknown>,
  idempotencyKey?: string
): void {
  const now = new Date().toISOString();
  const key = idempotencyKey || `${entityTable}:${entityId}:${operation}:${crypto.randomUUID()}`;
  execSql(
    db,
    `INSERT OR IGNORE INTO sync_queue (
      id, shop_id, entity_table, entity_id, operation, payload_json,
      idempotency_key, status, retry_count, last_error, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, ?, ?)`,
    [crypto.randomUUID(), shopId, entityTable, entityId, operation, JSON.stringify(payload), key, now, now]
  );
}

function resolveUnitMultiplier(
  db: Database,
  productId: string,
  unit: UnitType,
  baseUnit: UnitType,
  explicitMultiplier?: number
): number {
  if (explicitMultiplier && Number.isFinite(explicitMultiplier) && explicitMultiplier > 0) {
    return explicitMultiplier;
  }
  if (unit === baseUnit) return 1;
  const conv = queryOne<{ multiplier: number }>(
    db,
    'SELECT multiplier FROM product_unit_conversions WHERE product_id = ? AND from_unit = ? AND to_unit = ?',
    [productId, unit, baseUnit]
  );
  if (conv && Number.isFinite(conv.multiplier) && conv.multiplier > 0) {
    return conv.multiplier;
  }
  if (unit === 'gram' && baseUnit === 'kg') return 0.001;
  if (unit === 'kg' && baseUnit === 'gram') return 1000;
  return 1;
}

let activeShopId: string | null = null;

export function setActiveShopId(shopId: string | null): void {
  activeShopId = shopId;
}

export function getActiveShopId(): string | null {
  return activeShopId;
}

export function requireActiveShopId(): string {
  if (!activeShopId) {
    throw new Error('Authentication required: please sign in to access shop data.');
  }
  return activeShopId;
}

export function logoutSession(): void {
  activeShopId = null;
}

export async function hasAnyRegisteredUsers(): Promise<boolean> {
  const db = await getSQLiteDb();
  const row = queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM users WHERE is_active = 1');
  return (row?.cnt || 0) > 0;
}

export async function loginWithCredentials(
  identifier: string,
  secret: string
): Promise<{ user: StaffUser; shop: ShopSettings }> {
  const cleanId = identifier.trim();
  const cleanSecret = secret.trim();
  if (!cleanId || !cleanSecret) {
    throw new Error('Username/email and password are required.');
  }
  const db = await getSQLiteDb();
  const row = queryOne<StaffUser>(
    db,
    `SELECT * FROM users
     WHERE is_active = 1
       AND (LOWER(username) = LOWER(?) OR (email != '' AND LOWER(email) = LOWER(?)))
     LIMIT 1`,
    [cleanId, cleanId]
  );
  if (!row) {
    throw new Error('Invalid username/email or password.');
  }
  const check = await verifyPinHash(cleanSecret, row.pin_hash);
  if (!check.valid) {
    throw new Error('Invalid username/email or password.');
  }
  if (check.needsUpgrade) {
    const upgradedHash = await hashPin(cleanSecret);
    const now = new Date().toISOString();
    execSql(db, 'UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ? AND shop_id = ?', [
      upgradedHash,
      now,
      row.id,
      row.shop_id,
    ]);
    await persistDb();
  }
  const shop = queryOne<ShopSettings>(db, 'SELECT * FROM shops WHERE id = ?', [row.shop_id]);
  if (!shop) {
    throw new Error('Shop record for this account could not be found.');
  }
  activeShopId = shop.id;
  return { user: { ...row, pin_hash: '' }, shop };
}

export async function registerUserAndShop(input: {
  shopName: string;
  shopNameBn?: string;
  fullName: string;
  username: string;
  email?: string;
  phone?: string;
  password: string;
  language?: 'en' | 'bn';
  authUserId?: string | null;
}): Promise<{ user: StaffUser; shop: ShopSettings }> {
  const cleanShop = input.shopName.trim();
  const cleanFullName = input.fullName.trim();
  const cleanUsername = input.username.trim();
  const cleanEmail = (input.email || '').trim();
  const cleanPhone = (input.phone || '').trim();
  const cleanPassword = input.password.trim();

  if (!cleanShop) {
    throw new Error('Shop name is required.');
  }
  if (!cleanFullName || cleanUsername.length < 3) {
    throw new Error('Full name and a username (at least 3 characters) are required.');
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(cleanUsername)) {
    throw new Error('Username may only contain letters, numbers, dots, underscores, or hyphens.');
  }
  if (cleanPassword.length < 4) {
    throw new Error('Password / PIN must be at least 4 characters.');
  }

  const db = await getSQLiteDb();
  const existingUser = queryOne<{ id: string }>(
    db,
    'SELECT id FROM users WHERE LOWER(username) = LOWER(?)',
    [cleanUsername]
  );
  if (existingUser) {
    throw new Error(`Username "${cleanUsername}" is already taken.`);
  }
  if (cleanEmail) {
    const existingEmail = queryOne<{ id: string }>(
      db,
      "SELECT id FROM users WHERE email != '' AND LOWER(email) = LOWER(?)",
      [cleanEmail]
    );
    if (existingEmail) {
      throw new Error(`Email "${cleanEmail}" is already registered.`);
    }
  }

  const shopId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const deviceId = await getOrCreateDeviceId();
  const now = new Date().toISOString();
  const pinHash = await hashPin(cleanPassword);
  const env = (import.meta as { env?: Record<string, string | undefined> }).env || {};

  const starterCategories = [
    { name: 'Rice & Grains', name_bn: 'চাল ও ডাল', color_hex: '#059669' },
    { name: 'Cooking Oil & Ghee', name_bn: 'তেল ও ঘি', color_hex: '#d97706' },
    { name: 'Spices & Condiments', name_bn: 'মসলা ও লবণ', color_hex: '#dc2626' },
    { name: 'Dairy & Bakery', name_bn: 'দুগ্ধ ও বেকারি', color_hex: '#0284c7' },
    { name: 'Beverages & Snacks', name_bn: 'পানীয় ও নাস্তা', color_hex: '#7c3aed' },
  ];

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO shops (id, name, name_bn, address, phone, currency, tax_rate, receipt_footer, thermal_width, language, supabase_url, supabase_anon_key, updated_at)
       VALUES (?, ?, ?, '', ?, 'BDT', 0, 'Thank you for shopping with us!', '80mm', ?, ?, ?, ?)`,
      [
        shopId,
        cleanShop,
        (input.shopNameBn || cleanShop).trim(),
        cleanPhone,
        input.language || 'en',
        env.VITE_SUPABASE_URL || '',
        env.VITE_SUPABASE_ANON_KEY || '',
        now,
      ]
    );

    const existingDeviceRow = queryOne<{ id: string }>(db, 'SELECT id FROM devices WHERE id = ?', [deviceId]);
    const shopDeviceId = existingDeviceRow ? crypto.randomUUID() : deviceId;
    execSql(
      db,
      `INSERT INTO devices (id, shop_id, device_name, platform, last_sync_at, created_at)
       VALUES (?, ?, 'Primary Register', 'web', NULL, ?)`,
      [shopDeviceId, shopId, now]
    );

    execSql(
      db,
      `INSERT INTO users (id, shop_id, full_name, username, role, pin_hash, email, auth_user_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'owner', ?, ?, ?, 1, ?, ?)`,
      [userId, shopId, cleanFullName, cleanUsername, pinHash, cleanEmail, input.authUserId ?? null, now, now]
    );

    const shopRow = queryOne<ShopSettings>(db, 'SELECT * FROM shops WHERE id = ?', [shopId])!;
    enqueueSyncTx(db, shopId, 'shops', shopId, 'INSERT', {
      id: shopRow.id,
      name: shopRow.name,
      name_bn: shopRow.name_bn,
      address: shopRow.address,
      phone: shopRow.phone,
      currency: shopRow.currency,
      tax_rate: shopRow.tax_rate,
      receipt_footer: shopRow.receipt_footer,
      thermal_width: shopRow.thermal_width,
      language: shopRow.language,
      updated_at: shopRow.updated_at,
    });

    const userRow = queryOne<StaffUser>(db, 'SELECT * FROM users WHERE id = ?', [userId])!;
    enqueueSyncTx(db, shopId, 'users', userId, 'INSERT', { ...userRow });

    for (let i = 0; i < starterCategories.length; i++) {
      const cat = starterCategories[i];
      const catId = crypto.randomUUID();
      execSql(
        db,
        `INSERT INTO categories (id, shop_id, name, name_bn, color_hex, sort_order, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
        [catId, shopId, cat.name, cat.name_bn, cat.color_hex, i + 1, now]
      );
      const catRow = queryOne<Category>(db, 'SELECT * FROM categories WHERE id = ?', [catId])!;
      enqueueSyncTx(db, shopId, 'categories', catId, 'INSERT', { ...catRow });
    }

    db.run('COMMIT;');
    await persistDb();
    activeShopId = shopId;
    return { user: { ...userRow, pin_hash: '' }, shop: shopRow };
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}

function generateSecureToken(length: number, alphabet: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export async function createIsolatedDemoShop(
  language: 'en' | 'bn' = 'en'
): Promise<{
  user: StaffUser;
  shop: ShopSettings;
  credentials: { username: string; password: string };
}> {
  const db = await getSQLiteDb();
  const deviceId = await getOrCreateDeviceId();
  const now = new Date().toISOString();
  const shopId = crypto.randomUUID();
  const ownerId = crypto.randomUUID();

  let demoUsername = `demo_${generateSecureToken(4, 'abcdefghjkmnpqrstuvwxyz23456789')}`;
  while (queryOne<{ id: string }>(db, 'SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [demoUsername])) {
    demoUsername = `demo_${generateSecureToken(5, 'abcdefghjkmnpqrstuvwxyz23456789')}`;
  }
  const demoPassword = generateSecureToken(8, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789');
  const pinHash = await hashPin(demoPassword);
  const env = (import.meta as { env?: Record<string, string | undefined> }).env || {};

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
      unit: 'kg' as UnitType,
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
      conversions: [
        { from: 'gram' as UnitType, to: 'kg' as UnitType, mult: 0.001, override: null },
        { from: 'box' as UnitType, to: 'kg' as UnitType, mult: 50, override: 3550 },
      ],
    },
    {
      cat: catRice,
      name: 'Deshi Masoor Dal',
      name_bn: 'দেশি মসুর ডাল',
      sku: 'GR-DAL-02',
      barcode: '8941100100029',
      unit: 'kg' as UnitType,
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
      conversions: [{ from: 'gram' as UnitType, to: 'kg' as UnitType, mult: 0.001, override: null }],
    },
    {
      cat: catOil,
      name: 'Rupchanda Soybean Oil',
      name_bn: 'রূপচাঁদা সয়াবিন তেল',
      sku: 'GR-OIL-03',
      barcode: '8941100200033',
      unit: 'litre' as UnitType,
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
      conversions: [{ from: 'box' as UnitType, to: 'litre' as UnitType, mult: 5, override: 810 }],
    },
    {
      cat: catDairy,
      name: 'Aarong Fresh Milk (1L)',
      name_bn: 'আড়ং ফ্রেশ দুধ (১ লিটার)',
      sku: 'GR-MLK-04',
      barcode: '8941100300047',
      unit: 'litre' as UnitType,
      frac: 0,
      cost: 84,
      retail: 95,
      wholesale: 90,
      minWholesale: 12,
      threshold: 10,
      stock: 18,
      expiry: inDays(5),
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
      unit: 'piece' as UnitType,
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
      conversions: [{ from: 'box' as UnitType, to: 'piece' as UnitType, mult: 30, override: 365 }],
    },
    {
      cat: catSpices,
      name: 'ACI Pure Salt (1kg)',
      name_bn: 'এসিআই পিওর লবণ (১ কেজি)',
      sku: 'GR-SLT-06',
      barcode: '8941100400068',
      unit: 'packet' as UnitType,
      frac: 0,
      cost: 34,
      retail: 42,
      wholesale: 38,
      minWholesale: 20,
      threshold: 15,
      stock: 9,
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
      unit: 'packet' as UnitType,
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
      unit: 'packet' as UnitType,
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
      conversions: [{ from: 'box' as UnitType, to: 'packet' as UnitType, mult: 24, override: 420 }],
    },
    {
      cat: catBeverages,
      name: 'Ispahani Mirzapore Tea 400g',
      name_bn: 'ইস্পাহানি মির্জাপুর চা ৪০০ গ্রাম',
      sku: 'GR-TEA-09',
      barcode: '8941100600093',
      unit: 'packet' as UnitType,
      frac: 0,
      cost: 190,
      retail: 225,
      wholesale: 208,
      minWholesale: 10,
      threshold: 8,
      stock: 6,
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
      unit: 'kg' as UnitType,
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
      conversions: [{ from: 'gram' as UnitType, to: 'kg' as UnitType, mult: 0.001, override: null }],
    },
  ];

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO shops (id, name, name_bn, address, phone, currency, tax_rate, receipt_footer, thermal_width, language, supabase_url, supabase_anon_key, updated_at)
       VALUES (?, ?, ?, ?, ?, 'BDT', 0, ?, '80mm', ?, ?, ?, ?)`,
      [
        shopId,
        'Deshi Fresh Demo Mart',
        'দেশি ফ্রেশ ডেমো মার্ট',
        'Road 11, Dhanmondi, Dhaka-1209',
        '+880 1700-000000',
        'ধন্যবাদ! আবার আসবেন / Thank you for shopping!',
        language,
        env.VITE_SUPABASE_URL || '',
        env.VITE_SUPABASE_ANON_KEY || '',
        now,
      ]
    );

    const existingDeviceRow = queryOne<{ id: string }>(db, 'SELECT id FROM devices WHERE id = ?', [deviceId]);
    const shopDeviceId = existingDeviceRow ? crypto.randomUUID() : deviceId;
    execSql(
      db,
      `INSERT INTO devices (id, shop_id, device_name, platform, last_sync_at, created_at)
       VALUES (?, ?, 'Demo Register', 'web', NULL, ?)`,
      [shopDeviceId, shopId, now]
    );

    execSql(
      db,
      `INSERT INTO users (id, shop_id, full_name, username, role, pin_hash, email, auth_user_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'owner', ?, '', NULL, 1, ?, ?)`,
      [ownerId, shopId, 'Demo Shop Owner', demoUsername, pinHash, now, now]
    );

    const shopRow = queryOne<ShopSettings>(db, 'SELECT * FROM shops WHERE id = ?', [shopId])!;
    enqueueSyncTx(db, shopId, 'shops', shopId, 'INSERT', {
      id: shopRow.id,
      name: shopRow.name,
      name_bn: shopRow.name_bn,
      address: shopRow.address,
      phone: shopRow.phone,
      currency: shopRow.currency,
      tax_rate: shopRow.tax_rate,
      receipt_footer: shopRow.receipt_footer,
      thermal_width: shopRow.thermal_width,
      language: shopRow.language,
      updated_at: shopRow.updated_at,
    });
    const userRow = queryOne<StaffUser>(db, 'SELECT * FROM users WHERE id = ?', [ownerId])!;
    enqueueSyncTx(db, shopId, 'users', ownerId, 'INSERT', { ...userRow });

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
      const catRow = queryOne<Category>(db, 'SELECT * FROM categories WHERE id = ?', [c[0] as string])!;
      enqueueSyncTx(db, shopId, 'categories', catRow.id, 'INSERT', { ...catRow });
    }

    const demoSuppliers = [
      [supACI, shopId, 'Kamal Hossain', 'ACI Consumer Brands', '+880 1819-223344', 'Tejgaon I/A, Dhaka', 14500],
      [supPran, shopId, 'Mehedi Hasan', 'PRAN-RFL Distribution', '+880 1911-556677', 'Badda, Dhaka', 6200],
    ];
    for (const s of demoSuppliers) {
      execSql(
        db,
        `INSERT INTO suppliers (id, shop_id, name, company, phone, address, current_payable, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [...s, now]
      );
      const supRow = queryOne<Supplier>(db, 'SELECT * FROM suppliers WHERE id = ?', [s[0] as string])!;
      enqueueSyncTx(db, shopId, 'suppliers', supRow.id, 'INSERT', { ...supRow });
    }

    const demoCustomers = [
      [custWalkIn, shopId, 'Walk-in Customer', '01700-000000', 'Local', 0, 0, 0],
      [custRahim, shopId, 'Md. Rahim Uddin', '01712-345678', 'Satmasjid Road, Dhaka', 15000, 1250, 1250],
      [custKarim, shopId, 'Karim General Store (Wholesale)', '01815-998877', 'Rayerbazar Market', 50000, 4800, 4800],
    ];
    for (const cu of demoCustomers) {
      execSql(
        db,
        `INSERT INTO customers (id, shop_id, name, phone, address, credit_limit, opening_due, current_due, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [...cu, now]
      );
      const custRow = queryOne<Customer>(db, 'SELECT * FROM customers WHERE id = ?', [cu[0] as string])!;
      enqueueSyncTx(db, shopId, 'customers', custRow.id, 'INSERT', { ...custRow });
    }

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
      const prodRow = queryOne<Product>(db, 'SELECT * FROM products WHERE id = ?', [prodId])!;
      enqueueSyncTx(db, shopId, 'products', prodId, 'INSERT', { ...prodRow });

      for (const conv of item.conversions) {
        const convId = crypto.randomUUID();
        execSql(
          db,
          `INSERT INTO product_unit_conversions (id, shop_id, product_id, from_unit, to_unit, multiplier, price_override)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [convId, shopId, prodId, conv.from, conv.to, conv.mult, conv.override]
        );
        const convRow = queryOne<UnitConversion>(db, 'SELECT * FROM product_unit_conversions WHERE id = ?', [convId])!;
        enqueueSyncTx(db, shopId, 'product_unit_conversions', convId, 'INSERT', { ...convRow });
      }

      execSql(
        db,
        `INSERT INTO product_batches (
          id, shop_id, product_id, variant_id, batch_number, expiry_date,
          cost_price, initial_qty, remaining_qty, supplier_id, received_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [batchId, shopId, prodId, item.batch, item.expiry, item.cost, item.stock, item.stock, item.sup, now, now]
      );
      const batchRow = queryOne<ProductBatch>(db, 'SELECT * FROM product_batches WHERE id = ?', [batchId])!;
      enqueueSyncTx(db, shopId, 'product_batches', batchId, 'INSERT', { ...batchRow });

      const ledgerId = crypto.randomUUID();
      execSql(
        db,
        `INSERT INTO stock_ledger (
          id, shop_id, product_id, variant_id, batch_id, movement_type,
          qty_delta, unit, base_qty_delta, reference_type, reference_id,
          note, device_id, created_by, created_at
        ) VALUES (?, ?, ?, NULL, ?, 'opening', ?, ?, ?, 'opening', ?, 'Demo shop opening stock', ?, ?, ?)`,
        [ledgerId, shopId, prodId, batchId, item.stock, item.unit, item.stock, prodId, deviceId, ownerId, now]
      );
      const ledgerRow = queryOne<StockLedgerEntry>(db, 'SELECT * FROM stock_ledger WHERE id = ?', [ledgerId])!;
      enqueueSyncTx(db, shopId, 'stock_ledger', ledgerId, 'INSERT', { ...ledgerRow });
    }

    db.run('COMMIT;');
    await persistDb();
    activeShopId = shopId;
    return {
      user: { ...userRow, pin_hash: '' },
      shop: shopRow,
      credentials: { username: demoUsername, password: demoPassword },
    };
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}

function assertActorHasRole(
  db: Database,
  actorId: string | undefined,
  allowedRoles: UserRole[],
  expectedShopId?: string
): void {
  if (!actorId) return;
  const actor = queryOne<{ role: UserRole; is_active: number; shop_id: string }>(
    db,
    'SELECT role, is_active, shop_id FROM users WHERE id = ?',
    [actorId]
  );
  if (!actor || actor.is_active !== 1 || !allowedRoles.includes(actor.role)) {
    throw new Error('Unauthorized: insufficient role permissions for this operation.');
  }
  if (expectedShopId && actor.shop_id !== expectedShopId) {
    throw new Error('Access denied: cannot access another shop.');
  }
}

export async function getShopSettings(): Promise<ShopSettings> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  const row = queryOne<ShopSettings>(db, 'SELECT * FROM shops WHERE id = ?', [shopId]);
  if (!row) throw new Error('Shop settings not initialized for active account.');
  return row;
}

export async function updateShopSettings(patch: Partial<ShopSettings>, actorId?: string): Promise<ShopSettings> {
  const db = await getSQLiteDb();
  const current = await getShopSettings();
  assertActorHasRole(db, actorId, ['owner', 'manager'], current.id);
  const now = new Date().toISOString();
  const { id: _ignoredShopId, ...safePatch } = patch;
  void _ignoredShopId;
  const updated: ShopSettings = { ...current, ...safePatch, id: current.id, updated_at: now };

  if (updated.tax_rate < 0 || !Number.isFinite(updated.tax_rate)) {
    throw new Error('Tax rate must be 0 or greater.');
  }

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `UPDATE shops SET
        name = ?, name_bn = ?, address = ?, phone = ?, currency = ?, tax_rate = ?,
        receipt_footer = ?, thermal_width = ?, language = ?, supabase_url = ?, supabase_anon_key = ?, updated_at = ?
       WHERE id = ?`,
      [
        updated.name,
        updated.name_bn,
        updated.address,
        updated.phone,
        updated.currency,
        updated.tax_rate,
        updated.receipt_footer,
        updated.thermal_width,
        updated.language,
        updated.supabase_url,
        updated.supabase_anon_key,
        now,
        updated.id,
      ]
    );
    enqueueSyncTx(db, updated.id, 'shops', updated.id, 'UPDATE', {
      id: updated.id,
      name: updated.name,
      name_bn: updated.name_bn,
      address: updated.address,
      phone: updated.phone,
      currency: updated.currency,
      tax_rate: updated.tax_rate,
      receipt_footer: updated.receipt_footer,
      thermal_width: updated.thermal_width,
      language: updated.language,
      updated_at: now,
    });
    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
  await persistDb();
  return updated;
}

// Users & RBAC (Strictly isolated to active shop)
export async function listStaffUsers(): Promise<StaffUser[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<StaffUser>(
    db,
    `SELECT id, shop_id, full_name, username, role, '' as pin_hash, email, auth_user_id, is_active, created_at, updated_at
     FROM users
     WHERE shop_id = ?
     ORDER BY created_at ASC`,
    [shopId]
  );
}

export async function verifyUserPin(userId: string, pin: string): Promise<StaffUser | null> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  const row = queryOne<StaffUser>(db, 'SELECT * FROM users WHERE id = ? AND shop_id = ? AND is_active = 1', [
    userId,
    shopId,
  ]);
  if (!row) return null;
  const check = await verifyPinHash(pin, row.pin_hash);
  if (!check.valid) return null;

  if (check.needsUpgrade) {
    const upgradedHash = await hashPin(pin);
    const now = new Date().toISOString();
    execSql(db, 'UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ? AND shop_id = ?', [
      upgradedHash,
      now,
      userId,
      shopId,
    ]);
    await persistDb();
  }

  return { ...row, pin_hash: '' };
}

export async function createStaffUser(
  input: {
    full_name: string;
    username: string;
    role: UserRole;
    pin: string;
    email: string;
  },
  actorId?: string
): Promise<StaffUser> {
  const db = await getSQLiteDb();
  const shop = await getShopSettings();
  assertActorHasRole(db, actorId, ['owner'], shop.id);

  const cleanUsername = input.username.trim();
  const cleanName = input.full_name.trim();
  if (!cleanName || !cleanUsername) {
    throw new Error('Full name and username are required.');
  }
  if (input.pin.trim().length < 4) {
    throw new Error('Terminal PIN must be at least 4 characters.');
  }
  const existing = queryOne<{ id: string }>(db, 'SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [cleanUsername]);
  if (existing) {
    throw new Error(`Username "${cleanUsername}" is already in use.`);
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const pinHash = await hashPin(input.pin.trim());

  const userRecord: StaffUser = {
    id,
    shop_id: shop.id,
    full_name: cleanName,
    username: cleanUsername,
    role: input.role,
    pin_hash: pinHash,
    email: (input.email || '').trim(),
    auth_user_id: null,
    is_active: 1,
    created_at: now,
    updated_at: now,
  };

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO users (id, shop_id, full_name, username, role, pin_hash, email, auth_user_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)`,
      [id, shop.id, userRecord.full_name, userRecord.username, userRecord.role, pinHash, userRecord.email, now, now]
    );
    enqueueSyncTx(db, shop.id, 'users', id, 'INSERT', { ...userRecord });
    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
  await persistDb();
  return { ...userRecord, pin_hash: '' };
}

export async function toggleUserActive(userId: string, active: boolean, actorId?: string): Promise<void> {
  const db = await getSQLiteDb();
  const shop = await getShopSettings();
  assertActorHasRole(db, actorId, ['owner'], shop.id);
  const target = queryOne<{ role: UserRole; shop_id: string }>(
    db,
    'SELECT role, shop_id FROM users WHERE id = ? AND shop_id = ?',
    [userId, shop.id]
  );
  if (!target) {
    throw new Error('User not found in your shop.');
  }
  if (!active && target.role === 'owner') {
    const activeOwners = queryOne<{ cnt: number }>(
      db,
      "SELECT COUNT(*) as cnt FROM users WHERE shop_id = ? AND role = 'owner' AND is_active = 1",
      [shop.id]
    );
    if ((activeOwners?.cnt || 0) <= 1) {
      throw new Error('Cannot disable the sole active owner account.');
    }
  }
  const now = new Date().toISOString();
  db.run('BEGIN TRANSACTION;');
  try {
    execSql(db, 'UPDATE users SET is_active = ?, updated_at = ? WHERE id = ? AND shop_id = ?', [
      active ? 1 : 0,
      now,
      userId,
      shop.id,
    ]);
    const fullRow = queryOne<StaffUser>(db, 'SELECT * FROM users WHERE id = ? AND shop_id = ?', [userId, shop.id]);
    if (fullRow) {
      enqueueSyncTx(db, shop.id, 'users', userId, 'UPDATE', { ...fullRow });
    }
    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
  await persistDb();
}

// Categories
export async function listCategories(): Promise<Category[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<Category>(
    db,
    'SELECT * FROM categories WHERE shop_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, name ASC',
    [shopId]
  );
}

export async function saveCategory(input: {
  id?: string;
  name: string;
  name_bn: string;
  color_hex: string;
}): Promise<Category> {
  const db = await getSQLiteDb();
  const shop = await getShopSettings();
  const now = new Date().toISOString();
  const id = input.id || crypto.randomUUID();
  const isEdit = Boolean(input.id);

  if (!input.name.trim()) {
    throw new Error('Category name is required.');
  }

  db.run('BEGIN TRANSACTION;');
  try {
    if (isEdit) {
      const existingCat = queryOne<{ id: string }>(db, 'SELECT id FROM categories WHERE id = ? AND shop_id = ?', [
        id,
        shop.id,
      ]);
      if (!existingCat) throw new Error('Category not found in your shop.');
      execSql(
        db,
        'UPDATE categories SET name = ?, name_bn = ?, color_hex = ?, updated_at = ? WHERE id = ? AND shop_id = ?',
        [input.name.trim(), input.name_bn.trim(), input.color_hex, now, id, shop.id]
      );
    } else {
      execSql(
        db,
        `INSERT INTO categories (id, shop_id, name, name_bn, color_hex, sort_order, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, NULL)`,
        [id, shop.id, input.name.trim(), input.name_bn.trim(), input.color_hex, now]
      );
    }
    const row = queryOne<Category>(db, 'SELECT * FROM categories WHERE id = ? AND shop_id = ?', [id, shop.id])!;
    enqueueSyncTx(db, shop.id, 'categories', id, isEdit ? 'UPDATE' : 'INSERT', { ...row });
    db.run('COMMIT;');
    await persistDb();
    return row;
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}

// Products, Variants, Unit Conversions
export async function listProducts(): Promise<Product[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<Product>(
    db,
    `SELECT p.*,
            c.name as category_name,
            COALESCE(sl_agg.stock_qty, 0) as current_stock,
            pb_agg.earliest_expiry as earliest_expiry
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id AND c.shop_id = p.shop_id
     LEFT JOIN (
       SELECT product_id, SUM(base_qty_delta) as stock_qty
       FROM stock_ledger
       WHERE shop_id = ?
       GROUP BY product_id
     ) sl_agg ON sl_agg.product_id = p.id
     LEFT JOIN (
       SELECT product_id, MIN(expiry_date) as earliest_expiry
       FROM product_batches
       WHERE shop_id = ? AND remaining_qty > 0 AND expiry_date IS NOT NULL
       GROUP BY product_id
     ) pb_agg ON pb_agg.product_id = p.id
     WHERE p.shop_id = ? AND p.deleted_at IS NULL
     ORDER BY p.name ASC`,
    [shopId, shopId, shopId]
  );
}

export async function listProductVariants(productId?: string): Promise<ProductVariant[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  if (productId) {
    return queryAll<ProductVariant>(
      db,
      'SELECT * FROM product_variants WHERE shop_id = ? AND product_id = ? AND deleted_at IS NULL',
      [shopId, productId]
    );
  }
  return queryAll<ProductVariant>(db, 'SELECT * FROM product_variants WHERE shop_id = ? AND deleted_at IS NULL', [
    shopId,
  ]);
}

export async function listUnitConversions(productId?: string): Promise<UnitConversion[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  if (productId) {
    return queryAll<UnitConversion>(
      db,
      'SELECT * FROM product_unit_conversions WHERE shop_id = ? AND product_id = ?',
      [shopId, productId]
    );
  }
  return queryAll<UnitConversion>(db, 'SELECT * FROM product_unit_conversions WHERE shop_id = ?', [shopId]);
}

export async function saveProduct(
  input: {
    id?: string;
    category_id: string;
    name: string;
    name_bn: string;
    sku: string;
    barcode: string;
    base_unit: UnitType;
    allow_fractional: number;
    cost_price: number;
    retail_price: number;
    wholesale_price: number;
    wholesale_min_qty: number;
    tax_rate: number;
    discount_percent: number;
    low_stock_threshold: number;
    opening_stock?: number;
    expiry_date?: string;
    conversions?: { from_unit: UnitType; multiplier: number; price_override: number | null }[];
  },
  actorId: string
): Promise<Product> {
  const db = await getSQLiteDb();
  const shop = await getShopSettings();
  assertActorHasRole(db, actorId, ['owner', 'manager', 'inventory_clerk'], shop.id);
  if (!input.name.trim() || !input.sku.trim() || !input.barcode.trim()) {
    throw new Error('Product name, SKU, and barcode are required.');
  }
  if (input.cost_price < 0 || input.retail_price < 0 || input.wholesale_price < 0 || input.low_stock_threshold < 0) {
    throw new Error('Prices and thresholds cannot be negative.');
  }

  const deviceId = await getOrCreateDeviceId();
  const now = new Date().toISOString();
  const id = input.id || crypto.randomUUID();
  const isEdit = Boolean(input.id);

  db.run('BEGIN TRANSACTION;');
  try {
    if (isEdit) {
      const existingProd = queryOne<{ id: string }>(db, 'SELECT id FROM products WHERE id = ? AND shop_id = ?', [
        id,
        shop.id,
      ]);
      if (!existingProd) {
        throw new Error('Product not found in your shop.');
      }
      execSql(
        db,
        `UPDATE products SET
          category_id = ?, name = ?, name_bn = ?, sku = ?, barcode = ?, base_unit = ?,
          allow_fractional = ?, cost_price = ?, retail_price = ?, wholesale_price = ?,
          wholesale_min_qty = ?, tax_rate = ?, discount_percent = ?, low_stock_threshold = ?,
          updated_at = ?
         WHERE id = ? AND shop_id = ?`,
        [
          input.category_id,
          input.name.trim(),
          input.name_bn.trim(),
          input.sku.trim(),
          input.barcode.trim(),
          input.base_unit,
          input.allow_fractional ?? 1,
          input.cost_price,
          input.retail_price,
          input.wholesale_price,
          input.wholesale_min_qty,
          input.tax_rate ?? 0,
          input.discount_percent ?? 0,
          input.low_stock_threshold ?? 0,
          now,
          id,
          shop.id,
        ]
      );
    } else {
      execSql(
        db,
        `INSERT INTO products (
          id, shop_id, category_id, name, name_bn, sku, barcode, base_unit,
          allow_fractional, cost_price, retail_price, wholesale_price, wholesale_min_qty,
          tax_rate, discount_percent, low_stock_threshold, has_variants, is_active,
          created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, NULL)`,
        [
          id,
          shop.id,
          input.category_id,
          input.name.trim(),
          input.name_bn.trim(),
          input.sku.trim(),
          input.barcode.trim(),
          input.base_unit,
          input.allow_fractional ?? 1,
          input.cost_price,
          input.retail_price,
          input.wholesale_price,
          input.wholesale_min_qty,
          input.tax_rate ?? 0,
          input.discount_percent ?? 0,
          input.low_stock_threshold ?? 0,
          now,
          now,
        ]
      );

      if ((input.opening_stock || 0) > 0) {
        const batchId = crypto.randomUUID();
        execSql(
          db,
          `INSERT INTO product_batches (
            id, shop_id, product_id, variant_id, batch_number, expiry_date,
            cost_price, initial_qty, remaining_qty, supplier_id, received_at, updated_at
          ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?, ?)`,
          [
            batchId,
            shop.id,
            id,
            `OPEN-${Date.now().toString().slice(-5)}`,
            input.expiry_date || null,
            input.cost_price,
            input.opening_stock!,
            input.opening_stock!,
            now,
            now,
          ]
        );
        const batchRow = queryOne<ProductBatch>(db, 'SELECT * FROM product_batches WHERE id = ?', [batchId]);
        if (batchRow) {
          enqueueSyncTx(db, shop.id, 'product_batches', batchId, 'INSERT', { ...batchRow });
        }

        const ledgerId = crypto.randomUUID();
        execSql(
          db,
          `INSERT INTO stock_ledger (
            id, shop_id, product_id, variant_id, batch_id, movement_type,
            qty_delta, unit, base_qty_delta, reference_type, reference_id,
            note, device_id, created_by, created_at
          ) VALUES (?, ?, ?, NULL, ?, 'opening', ?, ?, ?, 'opening', ?, 'Opening inventory', ?, ?, ?)`,
          [
            ledgerId,
            shop.id,
            id,
            batchId,
            input.opening_stock!,
            input.base_unit,
            input.opening_stock!,
            id,
            deviceId,
            actorId,
            now,
          ]
        );
        const ledgerRow = queryOne<StockLedgerEntry>(db, 'SELECT * FROM stock_ledger WHERE id = ?', [ledgerId]);
        if (ledgerRow) {
          enqueueSyncTx(db, shop.id, 'stock_ledger', ledgerId, 'INSERT', { ...ledgerRow });
        }
      }
    }

    if (input.conversions) {
      execSql(db, 'DELETE FROM product_unit_conversions WHERE product_id = ? AND shop_id = ?', [id, shop.id]);
      for (const conv of input.conversions) {
        const convId = crypto.randomUUID();
        const priceOverride = conv.price_override ?? null;
        execSql(
          db,
          `INSERT INTO product_unit_conversions (id, shop_id, product_id, from_unit, to_unit, multiplier, price_override, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [convId, shop.id, id, conv.from_unit, input.base_unit, conv.multiplier, priceOverride, now]
        );
        enqueueSyncTx(db, shop.id, 'product_unit_conversions', convId, 'INSERT', {
          id: convId,
          shop_id: shop.id,
          product_id: id,
          from_unit: conv.from_unit,
          to_unit: input.base_unit,
          multiplier: conv.multiplier,
          price_override: priceOverride,
          updated_at: now,
        });
      }
    }

    const row = queryOne<Product>(db, 'SELECT * FROM products WHERE id = ? AND shop_id = ?', [id, shop.id])!;
    enqueueSyncTx(db, shop.id, 'products', id, isEdit ? 'UPDATE' : 'INSERT', { ...row });
    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
  await persistDb();
  const list = await listProducts();
  return list.find((p) => p.id === id)!;
}

export async function addProductVariant(input: {
  product_id: string;
  variant_name: string;
  sku: string;
  barcode: string;
  retail_price: number;
  wholesale_price: number;
  cost_price: number;
  unit_multiplier: number;
  unit_label: UnitType;
}): Promise<ProductVariant> {
  const db = await getSQLiteDb();
  if (!input.variant_name.trim() || input.unit_multiplier <= 0) {
    throw new Error('Variant name and positive unit multiplier are required.');
  }
  if (input.retail_price < 0 || input.wholesale_price < 0 || input.cost_price < 0) {
    throw new Error('Variant prices cannot be negative.');
  }
  const shop = await getShopSettings();
  const parentProd = queryOne<{ id: string }>(db, 'SELECT id FROM products WHERE id = ? AND shop_id = ?', [
    input.product_id,
    shop.id,
  ]);
  if (!parentProd) {
    throw new Error('Product not found in your shop.');
  }
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO product_variants (
        id, shop_id, product_id, variant_name, sku, barcode,
        retail_price, wholesale_price, cost_price, unit_multiplier, unit_label,
        updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        id,
        shop.id,
        input.product_id,
        input.variant_name.trim(),
        input.sku.trim(),
        input.barcode.trim(),
        input.retail_price,
        input.wholesale_price,
        input.cost_price,
        input.unit_multiplier,
        input.unit_label,
        now,
      ]
    );
    execSql(db, 'UPDATE products SET has_variants = 1, updated_at = ? WHERE id = ? AND shop_id = ?', [
      now,
      input.product_id,
      shop.id,
    ]);
    const parentRow = queryOne<Product>(db, 'SELECT * FROM products WHERE id = ? AND shop_id = ?', [
      input.product_id,
      shop.id,
    ]);
    if (parentRow) {
      enqueueSyncTx(db, shop.id, 'products', input.product_id, 'UPDATE', { ...parentRow });
    }
    const row = queryOne<ProductVariant>(db, 'SELECT * FROM product_variants WHERE id = ? AND shop_id = ?', [
      id,
      shop.id,
    ])!;
    enqueueSyncTx(db, shop.id, 'product_variants', id, 'INSERT', { ...row });
    db.run('COMMIT;');
    await persistDb();
    return row;
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}

// Batches & Stock Ledger (Immutable!)
export async function listBatches(): Promise<ProductBatch[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<ProductBatch>(
    db,
    `SELECT pb.*, p.name as product_name
     FROM product_batches pb
     JOIN products p ON p.id = pb.product_id AND p.shop_id = pb.shop_id
     WHERE pb.shop_id = ?
     ORDER BY pb.expiry_date IS NULL, pb.expiry_date ASC`,
    [shopId]
  );
}

export async function listStockLedger(limit = 200): Promise<StockLedgerEntry[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<StockLedgerEntry>(
    db,
    `SELECT sl.*, p.name as product_name
     FROM stock_ledger sl
     JOIN products p ON p.id = sl.product_id AND p.shop_id = sl.shop_id
     WHERE sl.shop_id = ?
     ORDER BY sl.created_at DESC
     LIMIT ?`,
    [shopId, limit]
  );
}

export async function recordStockAdjustment(input: {
  product_id: string;
  batch_id?: string | null;
  qty_delta: number;
  unit: UnitType;
  note: string;
  actor_id: string;
}): Promise<void> {
  const db = await getSQLiteDb();
  const shop = await getShopSettings();
  assertActorHasRole(db, input.actor_id, ['owner', 'manager', 'inventory_clerk'], shop.id);
  if (!Number.isFinite(input.qty_delta) || input.qty_delta === 0) {
    throw new Error('Adjustment quantity must be non-zero.');
  }
  const prod = queryOne<{ base_unit: UnitType }>(
    db,
    'SELECT base_unit FROM products WHERE id = ? AND shop_id = ?',
    [input.product_id, shop.id]
  );
  if (!prod) throw new Error('Product not found in your shop.');
  const mult = resolveUnitMultiplier(db, input.product_id, input.unit, prod.base_unit);
  const baseQtyDelta = Number((input.qty_delta * mult).toFixed(4));

  const deviceId = await getOrCreateDeviceId();
  const now = new Date().toISOString();
  const ledgerId = crypto.randomUUID();

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO stock_ledger (
        id, shop_id, product_id, variant_id, batch_id, movement_type,
        qty_delta, unit, base_qty_delta, reference_type, reference_id,
        note, device_id, created_by, created_at
      ) VALUES (?, ?, ?, NULL, ?, 'adjustment', ?, ?, ?, 'manual_adjustment', ?, ?, ?, ?, ?)`,
      [
        ledgerId,
        shop.id,
        input.product_id,
        input.batch_id || null,
        input.qty_delta,
        input.unit,
        baseQtyDelta,
        ledgerId,
        input.note,
        deviceId,
        input.actor_id,
        now,
      ]
    );

    if (input.batch_id) {
      execSql(
        db,
        'UPDATE product_batches SET remaining_qty = MAX(0, remaining_qty + ?), updated_at = ? WHERE id = ? AND shop_id = ?',
        [baseQtyDelta, now, input.batch_id, shop.id]
      );
      const batchRow = queryOne<ProductBatch>(
        db,
        'SELECT * FROM product_batches WHERE id = ? AND shop_id = ?',
        [input.batch_id, shop.id]
      );
      if (batchRow) {
        enqueueSyncTx(db, shop.id, 'product_batches', input.batch_id, 'UPDATE', { ...batchRow });
      }
    }

    const ledgerRow = queryOne<StockLedgerEntry>(db, 'SELECT * FROM stock_ledger WHERE id = ?', [ledgerId])!;
    enqueueSyncTx(db, shop.id, 'stock_ledger', ledgerId, 'INSERT', { ...ledgerRow });
    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
  await persistDb();
}

// POS Checkout (Offline-First Transactional Sale + FEFO Batch Deduction + Ledger + Sync Queue)
export async function completePosSale(input: {
  customer_id: string | null;
  cashier_id: string;
  price_tier: PriceTier;
  discount_amount: number;
  paid_amount: number;
  payment_method: PaymentMethod;
  status: 'completed' | 'held';
  note: string;
  items: {
    product_id: string;
    variant_id: string | null;
    product_name: string;
    unit: UnitType;
    unit_multiplier: number;
    quantity: number;
    unit_price: number;
    discount_amount: number;
    tax_rate: number;
    cost_price: number;
  }[];
}): Promise<SaleRecord> {
  if (input.items.length === 0) {
    throw new Error('Cannot complete an empty bill.');
  }
  for (const it of input.items) {
    if (!Number.isFinite(it.quantity) || it.quantity <= 0) {
      throw new Error(`Invalid quantity for ${it.product_name}.`);
    }
    if (!Number.isFinite(it.unit_price) || it.unit_price < 0) {
      throw new Error(`Invalid unit price for ${it.product_name}.`);
    }
    if (!Number.isFinite(it.unit_multiplier) || it.unit_multiplier <= 0) {
      throw new Error(`Invalid unit multiplier for ${it.product_name}.`);
    }
  }
  if (!Number.isFinite(input.discount_amount) || input.discount_amount < 0) {
    throw new Error('Discount amount cannot be negative.');
  }
  if (!Number.isFinite(input.paid_amount) || input.paid_amount < 0) {
    throw new Error('Paid amount cannot be negative.');
  }

  const db = await getSQLiteDb();
  const shop = await getShopSettings();
  assertActorHasRole(db, input.cashier_id, ['owner', 'manager', 'cashier'], shop.id);
  for (const it of input.items) {
    const ownedProd = queryOne<{ id: string }>(
      db,
      'SELECT id FROM products WHERE id = ? AND shop_id = ? AND deleted_at IS NULL',
      [it.product_id, shop.id]
    );
    if (!ownedProd) {
      throw new Error(`Access denied: product "${it.product_name}" does not belong to your shop.`);
    }
  }
  if (input.customer_id) {
    const ownedCustomer = queryOne<{ id: string }>(
      db,
      'SELECT id FROM customers WHERE id = ? AND shop_id = ? AND deleted_at IS NULL',
      [input.customer_id, shop.id]
    );
    if (!ownedCustomer) {
      throw new Error('Access denied: customer does not belong to your shop.');
    }
  }

  const deviceId = await getOrCreateDeviceId();
  const now = new Date().toISOString();
  const saleId = crypto.randomUUID();
  const idempotencyKey = `sale:${deviceId}:${crypto.randomUUID()}`;
  const invoiceNo = `INV-${now.slice(2, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

  let subtotal = 0;
  let taxTotal = 0;
  for (const it of input.items) {
    const lineGross = it.quantity * it.unit_price;
    const lineNet = Math.max(0, lineGross - it.discount_amount);
    const lineTax = (lineNet * (it.tax_rate || shop.tax_rate)) / 100;
    subtotal += lineNet;
    taxTotal += lineTax;
  }

  const clampedOrderDiscount = Math.min(input.discount_amount, subtotal + taxTotal);
  const totalAmount = Number(Math.max(0, subtotal - clampedOrderDiscount + taxTotal).toFixed(2));
  const dueAmount = input.status === 'held' ? 0 : Number(Math.max(0, totalAmount - input.paid_amount).toFixed(2));
  const changeAmount = input.status === 'held' ? 0 : Number(Math.max(0, input.paid_amount - totalAmount).toFixed(2));

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO sales (
        id, shop_id, invoice_no, customer_id, cashier_id, price_tier,
        subtotal, discount_amount, tax_amount, total_amount, paid_amount, due_amount, change_amount,
        payment_method, status, note, idempotency_key, device_id, sync_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [
        saleId,
        shop.id,
        invoiceNo,
        input.customer_id,
        input.cashier_id,
        input.price_tier,
        Number(subtotal.toFixed(2)),
        Number(clampedOrderDiscount.toFixed(2)),
        Number(taxTotal.toFixed(2)),
        totalAmount,
        input.paid_amount,
        dueAmount,
        changeAmount,
        input.payment_method,
        input.status,
        input.note,
        idempotencyKey,
        deviceId,
        now,
        now,
      ]
    );

    const itemPayloads: Record<string, unknown>[] = [];
    for (const it of input.items) {
      const baseQty = Number((it.quantity * it.unit_multiplier).toFixed(4));
      const lineNet = Math.max(0, it.quantity * it.unit_price - it.discount_amount);
      const lineTax = (lineNet * (it.tax_rate || shop.tax_rate)) / 100;
      const lineTotal = Number((lineNet + lineTax).toFixed(2));
      const itemId = crypto.randomUUID();

      // Pick earliest expiring batch (FEFO) inside active shop
      let pickedBatchId: string | null = null;
      if (input.status === 'completed') {
        const batches = queryAll<ProductBatch>(
          db,
          `SELECT * FROM product_batches WHERE product_id = ? AND shop_id = ? AND remaining_qty > 0
           ORDER BY expiry_date IS NULL, expiry_date ASC`,
          [it.product_id, shop.id]
        );
        let toDeduct = baseQty;
        for (const b of batches) {
          if (toDeduct <= 0) break;
          if (!pickedBatchId) pickedBatchId = b.id;
          const take = Math.min(b.remaining_qty, toDeduct);
          execSql(
            db,
            'UPDATE product_batches SET remaining_qty = remaining_qty - ?, updated_at = ? WHERE id = ? AND shop_id = ?',
            [take, now, b.id, shop.id]
          );
          const updatedBatch = queryOne<ProductBatch>(
            db,
            'SELECT * FROM product_batches WHERE id = ? AND shop_id = ?',
            [b.id, shop.id]
          );
          if (updatedBatch) {
            enqueueSyncTx(db, shop.id, 'product_batches', b.id, 'UPDATE', { ...updatedBatch });
          }
          toDeduct -= take;
        }

        // Immutable stock_ledger deduction (never overwrites stock)
        const ledgerId = crypto.randomUUID();
        execSql(
          db,
          `INSERT INTO stock_ledger (
            id, shop_id, product_id, variant_id, batch_id, movement_type,
            qty_delta, unit, base_qty_delta, reference_type, reference_id,
            note, device_id, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, 'sale', ?, ?, ?, 'sale', ?, ?, ?, ?, ?)`,
          [
            ledgerId,
            shop.id,
            it.product_id,
            it.variant_id,
            pickedBatchId,
            -it.quantity,
            it.unit,
            -baseQty,
            saleId,
            `POS Sale ${invoiceNo}`,
            deviceId,
            input.cashier_id,
            now,
          ]
        );
        const ledgerRow = queryOne<StockLedgerEntry>(db, 'SELECT * FROM stock_ledger WHERE id = ?', [ledgerId]);
        if (ledgerRow) {
          enqueueSyncTx(db, shop.id, 'stock_ledger', ledgerId, 'INSERT', { ...ledgerRow });
        }
      }

      const unitCost = Number((it.cost_price * (it.variant_id ? 1 : it.unit_multiplier)).toFixed(4));
      execSql(
        db,
        `INSERT INTO sale_items (
          id, shop_id, sale_id, product_id, variant_id, batch_id,
          product_name, unit, quantity, base_quantity, unit_price,
          discount_amount, tax_amount, total_price, cost_price
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          itemId,
          shop.id,
          saleId,
          it.product_id,
          it.variant_id,
          pickedBatchId,
          it.product_name,
          it.unit,
          it.quantity,
          baseQty,
          it.unit_price,
          it.discount_amount,
          Number(lineTax.toFixed(2)),
          lineTotal,
          unitCost,
        ]
      );

      itemPayloads.push({
        id: itemId,
        shop_id: shop.id,
        sale_id: saleId,
        product_id: it.product_id,
        variant_id: it.variant_id,
        batch_id: pickedBatchId,
        product_name: it.product_name,
        unit: it.unit,
        quantity: it.quantity,
        base_quantity: baseQty,
        unit_price: it.unit_price,
        discount_amount: it.discount_amount,
        tax_amount: Number(lineTax.toFixed(2)),
        total_price: lineTotal,
        cost_price: unitCost,
      });
    }

    if (input.status === 'completed' && dueAmount > 0 && input.customer_id) {
      execSql(db, 'UPDATE customers SET current_due = current_due + ?, updated_at = ? WHERE id = ? AND shop_id = ?', [
        dueAmount,
        now,
        input.customer_id,
        shop.id,
      ]);
      const custRow = queryOne<Customer>(db, 'SELECT * FROM customers WHERE id = ? AND shop_id = ?', [
        input.customer_id,
        shop.id,
      ]);
      if (custRow) {
        enqueueSyncTx(db, shop.id, 'customers', input.customer_id, 'UPDATE', { ...custRow });
      }
    }

    if (input.status === 'completed') {
      enqueueSyncTx(
        db,
        shop.id,
        'sales',
        saleId,
        'INSERT',
        {
          id: saleId,
          shop_id: shop.id,
          invoice_no: invoiceNo,
          customer_id: input.customer_id,
          cashier_id: input.cashier_id,
          price_tier: input.price_tier,
          subtotal: Number(subtotal.toFixed(2)),
          discount_amount: Number(clampedOrderDiscount.toFixed(2)),
          tax_amount: Number(taxTotal.toFixed(2)),
          total_amount: totalAmount,
          paid_amount: input.paid_amount,
          due_amount: dueAmount,
          change_amount: changeAmount,
          payment_method: input.payment_method,
          status: input.status,
          note: input.note,
          idempotency_key: idempotencyKey,
          device_id: deviceId,
          created_at: now,
          updated_at: now,
          items: itemPayloads,
        },
        idempotencyKey
      );
    }

    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }

  await persistDb();
  const created = await getSaleById(saleId);
  return created!;
}

export async function listSales(limit = 100): Promise<SaleRecord[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<SaleRecord>(
    db,
    `SELECT s.*, c.name as customer_name, u.full_name as cashier_name
     FROM sales s
     LEFT JOIN customers c ON c.id = s.customer_id AND c.shop_id = s.shop_id
     LEFT JOIN users u ON u.id = s.cashier_id AND u.shop_id = s.shop_id
     WHERE s.shop_id = ?
     ORDER BY s.created_at DESC
     LIMIT ?`,
    [shopId, limit]
  );
}

export async function getSaleById(saleId: string): Promise<SaleRecord | null> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  const sale = queryOne<SaleRecord>(
    db,
    `SELECT s.*, c.name as customer_name, u.full_name as cashier_name
     FROM sales s
     LEFT JOIN customers c ON c.id = s.customer_id AND c.shop_id = s.shop_id
     LEFT JOIN users u ON u.id = s.cashier_id AND u.shop_id = s.shop_id
     WHERE s.id = ? AND s.shop_id = ?`,
    [saleId, shopId]
  );
  if (!sale) return null;
  sale.items = queryAll(db, 'SELECT * FROM sale_items WHERE sale_id = ? AND shop_id = ?', [saleId, shopId]);
  return sale;
}

export async function resumeOrDeleteHeldSale(saleId: string): Promise<SaleRecord | null> {
  const sale = await getSaleById(saleId);
  if (!sale) return null;
  const shopId = requireActiveShopId();
  const db = await getSQLiteDb();
  db.run('BEGIN TRANSACTION;');
  try {
    execSql(db, 'DELETE FROM sale_items WHERE sale_id = ? AND shop_id = ?', [saleId, shopId]);
    execSql(db, 'DELETE FROM sales WHERE id = ? AND shop_id = ?', [saleId, shopId]);
    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
  await persistDb();
  return sale;
}

// Customers & Due Management
export async function listCustomers(): Promise<Customer[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<Customer>(
    db,
    'SELECT * FROM customers WHERE shop_id = ? AND deleted_at IS NULL ORDER BY current_due DESC, name ASC',
    [shopId]
  );
}

export async function saveCustomer(input: {
  id?: string;
  name: string;
  phone: string;
  address: string;
  credit_limit: number;
  opening_due: number;
}): Promise<Customer> {
  const db = await getSQLiteDb();
  if (!input.name.trim()) {
    throw new Error('Customer name is required.');
  }
  if (input.credit_limit < 0 || input.opening_due < 0) {
    throw new Error('Credit limit and opening due cannot be negative.');
  }
  const shop = await getShopSettings();
  const now = new Date().toISOString();
  const id = input.id || crypto.randomUUID();
  const isEdit = Boolean(input.id);

  db.run('BEGIN TRANSACTION;');
  try {
    if (isEdit) {
      const existing = queryOne<{ id: string }>(db, 'SELECT id FROM customers WHERE id = ? AND shop_id = ?', [
        id,
        shop.id,
      ]);
      if (!existing) throw new Error('Customer not found in your shop.');
      execSql(
        db,
        'UPDATE customers SET name = ?, phone = ?, address = ?, credit_limit = ?, updated_at = ? WHERE id = ? AND shop_id = ?',
        [input.name.trim(), input.phone.trim(), input.address.trim(), input.credit_limit, now, id, shop.id]
      );
    } else {
      execSql(
        db,
        `INSERT INTO customers (id, shop_id, name, phone, address, credit_limit, opening_due, current_due, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [id, shop.id, input.name.trim(), input.phone.trim(), input.address.trim(), input.credit_limit, input.opening_due, input.opening_due, now]
      );
    }
    const row = queryOne<Customer>(db, 'SELECT * FROM customers WHERE id = ? AND shop_id = ?', [id, shop.id])!;
    enqueueSyncTx(db, shop.id, 'customers', id, isEdit ? 'UPDATE' : 'INSERT', { ...row });
    db.run('COMMIT;');
    await persistDb();
    return row;
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}

export async function recordCustomerPayment(input: {
  customer_id: string;
  amount: number;
  payment_method: string;
  note: string;
  actor_id: string;
}): Promise<void> {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('Payment amount must be greater than 0.');
  }
  const db = await getSQLiteDb();
  const shop = await getShopSettings();
  assertActorHasRole(db, input.actor_id, ['owner', 'manager', 'cashier'], shop.id);
  const ownedCustomer = queryOne<{ id: string }>(
    db,
    'SELECT id FROM customers WHERE id = ? AND shop_id = ? AND deleted_at IS NULL',
    [input.customer_id, shop.id]
  );
  if (!ownedCustomer) {
    throw new Error('Customer not found in your shop.');
  }

  const deviceId = await getOrCreateDeviceId();
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO customer_payments (id, shop_id, customer_id, sale_id, amount, payment_method, note, device_id, created_by, created_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      [id, shop.id, input.customer_id, input.amount, input.payment_method, input.note, deviceId, input.actor_id, now]
    );
    execSql(db, 'UPDATE customers SET current_due = MAX(0, current_due - ?), updated_at = ? WHERE id = ? AND shop_id = ?', [
      input.amount,
      now,
      input.customer_id,
      shop.id,
    ]);
    const custRow = queryOne<Customer>(db, 'SELECT * FROM customers WHERE id = ? AND shop_id = ?', [
      input.customer_id,
      shop.id,
    ]);
    if (custRow) {
      enqueueSyncTx(db, shop.id, 'customers', input.customer_id, 'UPDATE', { ...custRow });
    }
    enqueueSyncTx(db, shop.id, 'customer_payments', id, 'INSERT', {
      id,
      shop_id: shop.id,
      customer_id: input.customer_id,
      sale_id: null,
      amount: input.amount,
      payment_method: input.payment_method,
      note: input.note,
      device_id: deviceId,
      created_by: input.actor_id,
      created_at: now,
    });
    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
  await persistDb();
}

export async function listCustomerPayments(): Promise<CustomerPayment[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<CustomerPayment>(
    db,
    `SELECT cp.*, c.name as customer_name
     FROM customer_payments cp
     JOIN customers c ON c.id = cp.customer_id AND c.shop_id = cp.shop_id
     WHERE cp.shop_id = ?
     ORDER BY cp.created_at DESC
     LIMIT 100`,
    [shopId]
  );
}

// Suppliers & Purchases
export async function listSuppliers(): Promise<Supplier[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<Supplier>(
    db,
    'SELECT * FROM suppliers WHERE shop_id = ? AND deleted_at IS NULL ORDER BY name ASC',
    [shopId]
  );
}

export async function saveSupplier(input: {
  id?: string;
  name: string;
  company: string;
  phone: string;
  address: string;
}): Promise<Supplier> {
  const db = await getSQLiteDb();
  if (!input.name.trim()) {
    throw new Error('Supplier contact name is required.');
  }
  const shop = await getShopSettings();
  const now = new Date().toISOString();
  const id = input.id || crypto.randomUUID();
  const isEdit = Boolean(input.id);

  db.run('BEGIN TRANSACTION;');
  try {
    if (isEdit) {
      const existing = queryOne<{ id: string }>(db, 'SELECT id FROM suppliers WHERE id = ? AND shop_id = ?', [
        id,
        shop.id,
      ]);
      if (!existing) throw new Error('Supplier not found in your shop.');
      execSql(
        db,
        'UPDATE suppliers SET name = ?, company = ?, phone = ?, address = ?, updated_at = ? WHERE id = ? AND shop_id = ?',
        [input.name.trim(), input.company.trim(), input.phone.trim(), input.address.trim(), now, id, shop.id]
      );
    } else {
      execSql(
        db,
        `INSERT INTO suppliers (id, shop_id, name, company, phone, address, current_payable, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL)`,
        [id, shop.id, input.name.trim(), input.company.trim(), input.phone.trim(), input.address.trim(), now]
      );
    }
    const row = queryOne<Supplier>(db, 'SELECT * FROM suppliers WHERE id = ? AND shop_id = ?', [id, shop.id])!;
    enqueueSyncTx(db, shop.id, 'suppliers', id, isEdit ? 'UPDATE' : 'INSERT', { ...row });
    db.run('COMMIT;');
    await persistDb();
    return row;
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}

export async function createPurchase(input: {
  supplier_id: string;
  paid_amount: number;
  note: string;
  actor_id: string;
  items: {
    product_id: string;
    unit: UnitType;
    unit_multiplier?: number;
    quantity: number;
    unit_cost: number;
    batch_number: string;
    expiry_date: string | null;
  }[];
}): Promise<PurchaseRecord> {
  const db = await getSQLiteDb();
  const shop = await getShopSettings();
  assertActorHasRole(db, input.actor_id, ['owner', 'manager', 'inventory_clerk'], shop.id);
  const ownedSupplier = queryOne<{ id: string }>(
    db,
    'SELECT id FROM suppliers WHERE id = ? AND shop_id = ? AND deleted_at IS NULL',
    [input.supplier_id, shop.id]
  );
  if (!ownedSupplier) {
    throw new Error('Access denied: supplier not found in your shop.');
  }
  if (input.items.length === 0) {
    throw new Error('At least one purchase item is required.');
  }
  if (!Number.isFinite(input.paid_amount) || input.paid_amount < 0) {
    throw new Error('Paid amount cannot be negative.');
  }
  for (const it of input.items) {
    if (!Number.isFinite(it.quantity) || it.quantity <= 0) {
      throw new Error('Purchase quantity must be greater than 0.');
    }
    if (!Number.isFinite(it.unit_cost) || it.unit_cost < 0) {
      throw new Error('Unit cost cannot be negative.');
    }
  }

  const deviceId = await getOrCreateDeviceId();
  const now = new Date().toISOString();
  const purchaseId = crypto.randomUUID();
  const idempotencyKey = `purchase:${deviceId}:${crypto.randomUUID()}`;
  const purchaseNo = `PO-${now.slice(2, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;

  const totalAmount = Number(input.items.reduce((sum, it) => sum + it.quantity * it.unit_cost, 0).toFixed(2));
  const dueAmount = Number(Math.max(0, totalAmount - input.paid_amount).toFixed(2));
  const status = dueAmount > 0 ? 'partial' : 'received';

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO purchases (
        id, shop_id, purchase_no, supplier_id, total_amount, paid_amount, due_amount,
        status, note, idempotency_key, device_id, sync_status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      [
        purchaseId,
        shop.id,
        purchaseNo,
        input.supplier_id,
        totalAmount,
        input.paid_amount,
        dueAmount,
        status,
        input.note,
        idempotencyKey,
        deviceId,
        input.actor_id,
        now,
        now,
      ]
    );

    const purchaseItemPayloads: Record<string, unknown>[] = [];
    for (const it of input.items) {
      const prod = queryOne<Product>(db, 'SELECT * FROM products WHERE id = ? AND shop_id = ?', [
        it.product_id,
        shop.id,
      ]);
      if (!prod) throw new Error('Purchased product not found in your shop.');
      const unitMult = resolveUnitMultiplier(db, it.product_id, it.unit, prod.base_unit, it.unit_multiplier);
      const baseQty = Number((it.quantity * unitMult).toFixed(4));
      const baseUnitCost = Number((it.unit_cost / unitMult).toFixed(4));
      const lineTotal = Number((it.quantity * it.unit_cost).toFixed(2));
      const piId = crypto.randomUUID();

      execSql(
        db,
        `INSERT INTO purchase_items (
          id, shop_id, purchase_id, product_id, variant_id, batch_number,
          expiry_date, unit, quantity, base_quantity, unit_cost, total_cost
        ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
        [
          piId,
          shop.id,
          purchaseId,
          it.product_id,
          it.batch_number,
          it.expiry_date,
          it.unit,
          it.quantity,
          baseQty,
          it.unit_cost,
          lineTotal,
        ]
      );
      purchaseItemPayloads.push({
        id: piId,
        shop_id: shop.id,
        purchase_id: purchaseId,
        product_id: it.product_id,
        variant_id: null,
        batch_number: it.batch_number,
        expiry_date: it.expiry_date,
        unit: it.unit,
        quantity: it.quantity,
        base_quantity: baseQty,
        unit_cost: it.unit_cost,
        total_cost: lineTotal,
      });

      const batchId = crypto.randomUUID();
      execSql(
        db,
        `INSERT INTO product_batches (
          id, shop_id, product_id, variant_id, batch_number, expiry_date,
          cost_price, initial_qty, remaining_qty, supplier_id, received_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          batchId,
          shop.id,
          it.product_id,
          it.batch_number,
          it.expiry_date,
          baseUnitCost,
          baseQty,
          baseQty,
          input.supplier_id,
          now,
          now,
        ]
      );
      const batchRow = queryOne<ProductBatch>(db, 'SELECT * FROM product_batches WHERE id = ?', [batchId]);
      if (batchRow) {
        enqueueSyncTx(db, shop.id, 'product_batches', batchId, 'INSERT', { ...batchRow });
      }

      execSql(db, 'UPDATE products SET cost_price = ?, updated_at = ? WHERE id = ? AND shop_id = ?', [
        baseUnitCost,
        now,
        it.product_id,
        shop.id,
      ]);
      const updatedProd = queryOne<Product>(db, 'SELECT * FROM products WHERE id = ? AND shop_id = ?', [
        it.product_id,
        shop.id,
      ]);
      if (updatedProd) {
        enqueueSyncTx(db, shop.id, 'products', it.product_id, 'UPDATE', { ...updatedProd });
      }

      const ledgerId = crypto.randomUUID();
      execSql(
        db,
        `INSERT INTO stock_ledger (
          id, shop_id, product_id, variant_id, batch_id, movement_type,
          qty_delta, unit, base_qty_delta, reference_type, reference_id,
          note, device_id, created_by, created_at
        ) VALUES (?, ?, ?, NULL, ?, 'purchase', ?, ?, ?, 'purchase', ?, ?, ?, ?, ?)`,
        [
          ledgerId,
          shop.id,
          it.product_id,
          batchId,
          it.quantity,
          it.unit,
          baseQty,
          purchaseId,
          `Purchase ${purchaseNo}`,
          deviceId,
          input.actor_id,
          now,
        ]
      );
      const ledgerRow = queryOne<StockLedgerEntry>(db, 'SELECT * FROM stock_ledger WHERE id = ?', [ledgerId]);
      if (ledgerRow) {
        enqueueSyncTx(db, shop.id, 'stock_ledger', ledgerId, 'INSERT', { ...ledgerRow });
      }
    }

    if (dueAmount > 0) {
      execSql(db, 'UPDATE suppliers SET current_payable = current_payable + ?, updated_at = ? WHERE id = ? AND shop_id = ?', [
        dueAmount,
        now,
        input.supplier_id,
        shop.id,
      ]);
      const supRow = queryOne<Supplier>(db, 'SELECT * FROM suppliers WHERE id = ? AND shop_id = ?', [
        input.supplier_id,
        shop.id,
      ]);
      if (supRow) {
        enqueueSyncTx(db, shop.id, 'suppliers', input.supplier_id, 'UPDATE', { ...supRow });
      }
    }

    const row = queryOne<PurchaseRecord>(db, 'SELECT * FROM purchases WHERE id = ?', [purchaseId])!;
    const { sync_status: _localSyncStatus, ...cloudPurchase } = row;
    void _localSyncStatus;
    enqueueSyncTx(
      db,
      shop.id,
      'purchases',
      purchaseId,
      'INSERT',
      { ...cloudPurchase, items: purchaseItemPayloads },
      idempotencyKey
    );
    db.run('COMMIT;');
    await persistDb();
    return row;
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}

export async function listPurchases(): Promise<PurchaseRecord[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<PurchaseRecord>(
    db,
    `SELECT p.*, s.name as supplier_name
     FROM purchases p
     LEFT JOIN suppliers s ON s.id = p.supplier_id AND s.shop_id = p.shop_id
     WHERE p.shop_id = ?
     ORDER BY p.created_at DESC
     LIMIT 100`,
    [shopId]
  );
}

// Expenses
export async function listExpenses(): Promise<ExpenseRecord[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<ExpenseRecord>(
    db,
    'SELECT * FROM expenses WHERE shop_id = ? ORDER BY expense_date DESC, created_at DESC LIMIT 150',
    [shopId]
  );
}

export async function createExpense(input: {
  category: string;
  title: string;
  amount: number;
  payment_method: string;
  expense_date: string;
  note: string;
  actor_id: string;
}): Promise<ExpenseRecord> {
  const db = await getSQLiteDb();
  const shop = await getShopSettings();
  assertActorHasRole(db, input.actor_id, ['owner', 'manager'], shop.id);
  if (!input.title.trim() || !Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('Expense title and positive amount are required.');
  }
  const deviceId = await getOrCreateDeviceId();
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const idempotencyKey = `expense:${deviceId}:${crypto.randomUUID()}`;

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO expenses (
        id, shop_id, category, title, amount, payment_method, expense_date,
        note, idempotency_key, device_id, sync_status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      [
        id,
        shop.id,
        input.category,
        input.title.trim(),
        input.amount,
        input.payment_method,
        input.expense_date,
        input.note,
        idempotencyKey,
        deviceId,
        input.actor_id,
        now,
        now,
      ]
    );
    const row = queryOne<ExpenseRecord>(db, 'SELECT * FROM expenses WHERE id = ?', [id])!;
    const { sync_status: _localSyncStatus, ...cloudExpense } = row;
    void _localSyncStatus;
    enqueueSyncTx(db, shop.id, 'expenses', id, 'INSERT', cloudExpense, idempotencyKey);
    db.run('COMMIT;');
    await persistDb();
    return row;
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}

// Sales & Purchase Returns
export async function listReturns(): Promise<ReturnRecord[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<ReturnRecord>(
    db,
    'SELECT * FROM returns WHERE shop_id = ? ORDER BY created_at DESC LIMIT 100',
    [shopId]
  );
}

export async function processReturn(input: {
  return_type: 'sale_return' | 'purchase_return';
  reference_id: string;
  party_id: string | null;
  refund_method: string;
  reason: string;
  actor_id: string;
  items: {
    product_id: string;
    quantity: number;
    unit: UnitType;
    unit_multiplier?: number;
    unit_price: number;
  }[];
}): Promise<ReturnRecord> {
  if (input.items.length === 0) {
    throw new Error('At least one return item is required.');
  }
  for (const it of input.items) {
    if (!Number.isFinite(it.quantity) || it.quantity <= 0 || !Number.isFinite(it.unit_price) || it.unit_price < 0) {
      throw new Error('Return quantity must be positive and unit price cannot be negative.');
    }
  }

  const db = await getSQLiteDb();
  const shop = await getShopSettings();
  assertActorHasRole(db, input.actor_id, ['owner', 'manager', 'cashier'], shop.id);
  if (input.return_type === 'sale_return') {
    const ownedSale = queryOne<{ id: string }>(db, 'SELECT id FROM sales WHERE id = ? AND shop_id = ?', [
      input.reference_id,
      shop.id,
    ]);
    if (!ownedSale) throw new Error('Access denied: sale invoice not found in your shop.');
  } else {
    const ownedPo = queryOne<{ id: string }>(db, 'SELECT id FROM purchases WHERE id = ? AND shop_id = ?', [
      input.reference_id,
      shop.id,
    ]);
    if (!ownedPo) throw new Error('Access denied: purchase order not found in your shop.');
  }
  const deviceId = await getOrCreateDeviceId();
  const now = new Date().toISOString();
  const returnId = crypto.randomUUID();
  const idempotencyKey = `return:${deviceId}:${crypto.randomUUID()}`;
  const prefix = input.return_type === 'sale_return' ? 'SR' : 'PR';
  const returnNo = `${prefix}-${now.slice(2, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;

  const totalAmount = Number(input.items.reduce((sum, it) => sum + it.quantity * it.unit_price, 0).toFixed(2));

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(
      db,
      `INSERT INTO returns (
        id, shop_id, return_no, return_type, reference_id, party_id,
        total_amount, refund_method, reason, idempotency_key, device_id,
        sync_status, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [
        returnId,
        shop.id,
        returnNo,
        input.return_type,
        input.reference_id,
        input.party_id,
        totalAmount,
        input.refund_method,
        input.reason,
        idempotencyKey,
        deviceId,
        input.actor_id,
        now,
      ]
    );

    const qtySign = input.return_type === 'sale_return' ? 1 : -1;
    const returnItemPayloads: Record<string, unknown>[] = [];

    for (const it of input.items) {
      const prod = queryOne<Product>(db, 'SELECT * FROM products WHERE id = ? AND shop_id = ?', [
        it.product_id,
        shop.id,
      ]);
      if (!prod) throw new Error('Returned product not found in your shop.');
      const mult = resolveUnitMultiplier(db, it.product_id, it.unit, prod.base_unit, it.unit_multiplier);
      const baseQty = Number((it.quantity * mult).toFixed(4));
      let affectedBatchId: string | null = null;

      if (input.return_type === 'sale_return') {
        const origSaleItem = queryOne<{ batch_id: string | null }>(
          db,
          'SELECT batch_id FROM sale_items WHERE sale_id = ? AND product_id = ? AND shop_id = ? LIMIT 1',
          [input.reference_id, it.product_id, shop.id]
        );
        affectedBatchId = origSaleItem?.batch_id || null;
        if (!affectedBatchId) {
          const fallbackBatch = queryOne<{ id: string }>(
            db,
            'SELECT id FROM product_batches WHERE product_id = ? AND shop_id = ? ORDER BY received_at DESC LIMIT 1',
            [it.product_id, shop.id]
          );
          affectedBatchId = fallbackBatch?.id || null;
        }
        if (affectedBatchId) {
          execSql(
            db,
            'UPDATE product_batches SET remaining_qty = remaining_qty + ?, updated_at = ? WHERE id = ? AND shop_id = ?',
            [baseQty, now, affectedBatchId, shop.id]
          );
          const updatedBatch = queryOne<ProductBatch>(
            db,
            'SELECT * FROM product_batches WHERE id = ? AND shop_id = ?',
            [affectedBatchId, shop.id]
          );
          if (updatedBatch) {
            enqueueSyncTx(db, shop.id, 'product_batches', affectedBatchId, 'UPDATE', { ...updatedBatch });
          }
        } else {
          affectedBatchId = crypto.randomUUID();
          execSql(
            db,
            `INSERT INTO product_batches (
              id, shop_id, product_id, variant_id, batch_number, expiry_date,
              cost_price, initial_qty, remaining_qty, supplier_id, received_at, updated_at
            ) VALUES (?, ?, ?, NULL, ?, NULL, ?, ?, ?, NULL, ?, ?)`,
            [affectedBatchId, shop.id, it.product_id, returnNo, prod.cost_price, baseQty, baseQty, now, now]
          );
          const createdBatch = queryOne<ProductBatch>(
            db,
            'SELECT * FROM product_batches WHERE id = ? AND shop_id = ?',
            [affectedBatchId, shop.id]
          );
          if (createdBatch) {
            enqueueSyncTx(db, shop.id, 'product_batches', affectedBatchId, 'INSERT', { ...createdBatch });
          }
        }
      } else {
        // purchase_return: deduct remaining_qty from batches (FEFO / most recent stock) inside shop
        const batches = queryAll<ProductBatch>(
          db,
          `SELECT * FROM product_batches WHERE product_id = ? AND shop_id = ? AND remaining_qty > 0
           ORDER BY expiry_date IS NULL, expiry_date ASC`,
          [it.product_id, shop.id]
        );
        let toDeduct = baseQty;
        for (const b of batches) {
          if (toDeduct <= 0) break;
          if (!affectedBatchId) affectedBatchId = b.id;
          const take = Math.min(b.remaining_qty, toDeduct);
          execSql(
            db,
            'UPDATE product_batches SET remaining_qty = MAX(0, remaining_qty - ?), updated_at = ? WHERE id = ? AND shop_id = ?',
            [take, now, b.id, shop.id]
          );
          const updatedBatch = queryOne<ProductBatch>(
            db,
            'SELECT * FROM product_batches WHERE id = ? AND shop_id = ?',
            [b.id, shop.id]
          );
          if (updatedBatch) {
            enqueueSyncTx(db, shop.id, 'product_batches', b.id, 'UPDATE', { ...updatedBatch });
          }
          toDeduct -= take;
        }
      }

      const riId = crypto.randomUUID();
      const lineTotal = Number((it.quantity * it.unit_price).toFixed(2));
      execSql(
        db,
        `INSERT INTO return_items (id, shop_id, return_id, product_id, variant_id, batch_id, quantity, unit, unit_price, total_price)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
        [riId, shop.id, returnId, it.product_id, affectedBatchId, it.quantity, it.unit, it.unit_price, lineTotal]
      );
      returnItemPayloads.push({
        id: riId,
        shop_id: shop.id,
        return_id: returnId,
        product_id: it.product_id,
        variant_id: null,
        batch_id: affectedBatchId,
        quantity: it.quantity,
        unit: it.unit,
        unit_price: it.unit_price,
        total_price: lineTotal,
      });

      const ledgerId = crypto.randomUUID();
      execSql(
        db,
        `INSERT INTO stock_ledger (
          id, shop_id, product_id, variant_id, batch_id, movement_type,
          qty_delta, unit, base_qty_delta, reference_type, reference_id,
          note, device_id, created_by, created_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ledgerId,
          shop.id,
          it.product_id,
          affectedBatchId,
          input.return_type,
          qtySign * it.quantity,
          it.unit,
          qtySign * baseQty,
          input.return_type,
          returnId,
          `${returnNo}: ${input.reason}`,
          deviceId,
          input.actor_id,
          now,
        ]
      );
      const ledgerRow = queryOne<StockLedgerEntry>(db, 'SELECT * FROM stock_ledger WHERE id = ?', [ledgerId]);
      if (ledgerRow) {
        enqueueSyncTx(db, shop.id, 'stock_ledger', ledgerId, 'INSERT', { ...ledgerRow });
      }
    }

    if (input.return_type === 'sale_return') {
      const origSale = queryOne<SaleRecord>(db, 'SELECT * FROM sales WHERE id = ? AND shop_id = ?', [
        input.reference_id,
        shop.id,
      ]);
      if (origSale) {
        const retAgg = queryOne<{ total: number }>(
          db,
          "SELECT COALESCE(SUM(total_amount), 0) as total FROM returns WHERE shop_id = ? AND return_type = 'sale_return' AND reference_id = ?",
          [shop.id, input.reference_id]
        );
        const totalReturned = retAgg?.total || totalAmount;
        const nextStatus = totalReturned >= origSale.total_amount - 0.01 ? 'returned' : 'partial_return';
        execSql(db, 'UPDATE sales SET status = ?, updated_at = ? WHERE id = ? AND shop_id = ?', [
          nextStatus,
          now,
          input.reference_id,
          shop.id,
        ]);
        const updatedSale = queryOne<SaleRecord>(db, 'SELECT * FROM sales WHERE id = ? AND shop_id = ?', [
          input.reference_id,
          shop.id,
        ]);
        if (updatedSale) {
          const { sync_status: _s, ...cloudSale } = updatedSale;
          void _s;
          enqueueSyncTx(db, shop.id, 'sales', input.reference_id, 'UPDATE', cloudSale);
        }
      }
      if (input.party_id && input.refund_method === 'due_adjustment') {
        execSql(
          db,
          'UPDATE customers SET current_due = MAX(0, current_due - ?), updated_at = ? WHERE id = ? AND shop_id = ?',
          [totalAmount, now, input.party_id, shop.id]
        );
        const custRow = queryOne<Customer>(db, 'SELECT * FROM customers WHERE id = ? AND shop_id = ?', [
          input.party_id,
          shop.id,
        ]);
        if (custRow) {
          enqueueSyncTx(db, shop.id, 'customers', input.party_id, 'UPDATE', { ...custRow });
        }
      }
    } else if (input.party_id) {
      execSql(
        db,
        'UPDATE suppliers SET current_payable = MAX(0, current_payable - ?), updated_at = ? WHERE id = ? AND shop_id = ?',
        [totalAmount, now, input.party_id, shop.id]
      );
      const supRow = queryOne<Supplier>(db, 'SELECT * FROM suppliers WHERE id = ? AND shop_id = ?', [
        input.party_id,
        shop.id,
      ]);
      if (supRow) {
        enqueueSyncTx(db, shop.id, 'suppliers', input.party_id, 'UPDATE', { ...supRow });
      }
    }

    const row = queryOne<ReturnRecord>(db, 'SELECT * FROM returns WHERE id = ?', [returnId])!;
    const { sync_status: _localSyncStatus, ...cloudReturn } = row;
    void _localSyncStatus;
    enqueueSyncTx(
      db,
      shop.id,
      'returns',
      returnId,
      'INSERT',
      { ...cloudReturn, items: returnItemPayloads },
      idempotencyKey
    );
    db.run('COMMIT;');
    await persistDb();
    return row;
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}

// Analytics & Reports (Strictly scoped to active shop)
export async function getDashboardSummary() {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  const today = new Date().toISOString().slice(0, 10);

  const todaySales = queryOne<{ count: number; revenue: number; due: number }>(
    db,
    `SELECT COUNT(*) as count, COALESCE(SUM(total_amount), 0) as revenue, COALESCE(SUM(due_amount), 0) as due
     FROM sales WHERE shop_id = ? AND status != 'held' AND substr(created_at, 1, 10) = ?`,
    [shopId, today]
  )!;

  const todayReturns = queryOne<{ total: number }>(
    db,
    `SELECT COALESCE(SUM(total_amount), 0) as total
     FROM returns WHERE shop_id = ? AND return_type = 'sale_return' AND substr(created_at, 1, 10) = ?`,
    [shopId, today]
  )!;

  const todayCogs = queryOne<{ cogs: number }>(
    db,
    `SELECT COALESCE(SUM(si.quantity * si.cost_price), 0) as cogs
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id AND s.shop_id = si.shop_id
     WHERE s.shop_id = ? AND s.status != 'held' AND substr(s.created_at, 1, 10) = ?`,
    [shopId, today]
  )!;

  const todayReturnedCogs = queryOne<{ cogs: number }>(
    db,
    `SELECT COALESCE(SUM(ABS(sl.base_qty_delta) * p.cost_price), 0) as cogs
     FROM stock_ledger sl
     JOIN products p ON p.id = sl.product_id AND p.shop_id = sl.shop_id
     WHERE sl.shop_id = ? AND sl.movement_type = 'sale_return' AND substr(sl.created_at, 1, 10) = ?`,
    [shopId, today]
  )!;

  const todayExpenses = queryOne<{ total: number }>(
    db,
    'SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE shop_id = ? AND expense_date = ?',
    [shopId, today]
  )!;

  const totalDue = queryOne<{ total: number }>(
    db,
    'SELECT COALESCE(SUM(current_due), 0) as total FROM customers WHERE shop_id = ? AND deleted_at IS NULL',
    [shopId]
  )!;

  const products = await listProducts();
  const lowStockProducts = products.filter((p) => p.current_stock <= p.low_stock_threshold);

  const soonLimit = new Date();
  soonLimit.setDate(soonLimit.getDate() + 30);
  const soonIso = soonLimit.toISOString().slice(0, 10);
  const expiringBatches = queryAll<ProductBatch>(
    db,
    `SELECT pb.*, p.name as product_name
     FROM product_batches pb
     JOIN products p ON p.id = pb.product_id AND p.shop_id = pb.shop_id
     WHERE pb.shop_id = ? AND pb.remaining_qty > 0 AND pb.expiry_date IS NOT NULL AND pb.expiry_date <= ?
     ORDER BY pb.expiry_date ASC`,
    [shopId, soonIso]
  );

  // 7-day trend
  const last7Days: { date: string; sales: number; expenses: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const iso = d.toISOString().slice(0, 10);
    const s = queryOne<{ total: number }>(
      db,
      `SELECT COALESCE(SUM(total_amount), 0) as total FROM sales WHERE shop_id = ? AND status != 'held' AND substr(created_at, 1, 10) = ?`,
      [shopId, iso]
    )!;
    const ret = queryOne<{ total: number }>(
      db,
      `SELECT COALESCE(SUM(total_amount), 0) as total FROM returns WHERE shop_id = ? AND return_type = 'sale_return' AND substr(created_at, 1, 10) = ?`,
      [shopId, iso]
    )!;
    const e = queryOne<{ total: number }>(
      db,
      'SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE shop_id = ? AND expense_date = ?',
      [shopId, iso]
    )!;
    last7Days.push({ date: iso.slice(5), sales: Math.max(0, s.total - ret.total), expenses: e.total });
  }

  const netTodayRevenue = Math.max(0, todaySales.revenue - todayReturns.total);
  const netTodayCogs = Math.max(0, todayCogs.cogs - todayReturnedCogs.cogs);

  return {
    todaySalesCount: todaySales.count,
    todayRevenue: Number(netTodayRevenue.toFixed(2)),
    todayDue: todaySales.due,
    todayGrossProfit: Number((netTodayRevenue - netTodayCogs).toFixed(2)),
    todayExpenses: todayExpenses.total,
    totalCustomerDue: totalDue.total,
    lowStockProducts,
    expiringBatches,
    last7Days,
  };
}

export async function getProfitAndLossReport(startDate: string, endDate: string) {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  const salesAgg = queryOne<{ revenue: number; tax: number; discount: number; count: number }>(
    db,
    `SELECT COUNT(*) as count,
            COALESCE(SUM(total_amount), 0) as revenue,
            COALESCE(SUM(tax_amount), 0) as tax,
            COALESCE(SUM(discount_amount), 0) as discount
     FROM sales
     WHERE shop_id = ? AND status != 'held' AND substr(created_at, 1, 10) BETWEEN ? AND ?`,
    [shopId, startDate, endDate]
  )!;

  const cogsAgg = queryOne<{ cogs: number }>(
    db,
    `SELECT COALESCE(SUM(si.quantity * si.cost_price), 0) as cogs
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id AND s.shop_id = si.shop_id
     WHERE s.shop_id = ? AND s.status != 'held' AND substr(s.created_at, 1, 10) BETWEEN ? AND ?`,
    [shopId, startDate, endDate]
  )!;

  const returnsAgg = queryOne<{ total: number }>(
    db,
    `SELECT COALESCE(SUM(total_amount), 0) as total
     FROM returns
     WHERE shop_id = ? AND return_type = 'sale_return' AND substr(created_at, 1, 10) BETWEEN ? AND ?`,
    [shopId, startDate, endDate]
  )!;

  const returnedCogsAgg = queryOne<{ cogs: number }>(
    db,
    `SELECT COALESCE(SUM(ABS(sl.base_qty_delta) * p.cost_price), 0) as cogs
     FROM stock_ledger sl
     JOIN products p ON p.id = sl.product_id AND p.shop_id = sl.shop_id
     WHERE sl.shop_id = ? AND sl.movement_type = 'sale_return' AND substr(sl.created_at, 1, 10) BETWEEN ? AND ?`,
    [shopId, startDate, endDate]
  )!;

  const expAgg = queryOne<{ total: number }>(
    db,
    'SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE shop_id = ? AND expense_date BETWEEN ? AND ?',
    [shopId, startDate, endDate]
  )!;

  const products = await listProducts();
  const stockValuationCost = products.reduce((sum, p) => sum + Math.max(0, p.current_stock) * p.cost_price, 0);
  const stockValuationRetail = products.reduce((sum, p) => sum + Math.max(0, p.current_stock) * p.retail_price, 0);

  const netCogs = Math.max(0, cogsAgg.cogs - returnedCogsAgg.cogs);
  const grossProfit = Number((salesAgg.revenue - returnsAgg.total - netCogs).toFixed(2));
  const netProfit = Number((grossProfit - expAgg.total).toFixed(2));

  return {
    salesCount: salesAgg.count,
    grossRevenue: salesAgg.revenue,
    salesReturns: returnsAgg.total,
    discountsGiven: salesAgg.discount,
    taxCollected: salesAgg.tax,
    cogs: Number(netCogs.toFixed(2)),
    grossProfit,
    operatingExpenses: expAgg.total,
    netProfit,
    stockValuationCost: Number(stockValuationCost.toFixed(2)),
    stockValuationRetail: Number(stockValuationRetail.toFixed(2)),
  };
}

// Sync Queue & Conflict Queries (Strictly scoped to active shop)
export async function listSyncQueue(): Promise<SyncQueueItem[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<SyncQueueItem>(
    db,
    'SELECT * FROM sync_queue WHERE shop_id = ? ORDER BY created_at DESC LIMIT 200',
    [shopId]
  );
}

export async function getSyncStats() {
  const db = await getSQLiteDb();
  const shopId = getActiveShopId();
  if (!shopId) {
    return { pending: 0, syncing: 0, synced: 0, failed: 0, conflicts: 0 };
  }
  const rows = queryAll<{ status: string; cnt: number }>(
    db,
    'SELECT status, COUNT(*) as cnt FROM sync_queue WHERE shop_id = ? GROUP BY status',
    [shopId]
  );
  const counts = { pending: 0, syncing: 0, synced: 0, failed: 0 };
  for (const r of rows) {
    if (r.status in counts) counts[r.status as keyof typeof counts] = r.cnt;
  }
  const conflicts = queryOne<{ cnt: number }>(
    db,
    "SELECT COUNT(*) as cnt FROM sync_conflicts WHERE shop_id = ? AND resolution = 'pending'",
    [shopId]
  )!;
  return { ...counts, conflicts: conflicts.cnt };
}

export async function listSyncConflicts(): Promise<SyncConflict[]> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  return queryAll<SyncConflict>(
    db,
    'SELECT * FROM sync_conflicts WHERE shop_id = ? ORDER BY created_at DESC',
    [shopId]
  );
}

export async function exportJsonSnapshot(): Promise<string> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  const tenantTables = [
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
  ];
  const snapshot: Record<string, unknown> = {
    exported_at: new Date().toISOString(),
    schema_version: 3,
    shop_id: shopId,
    tables: {
      shops: queryAll(db, 'SELECT * FROM "shops" WHERE id = ?', [shopId]),
    },
  };
  for (const t of tenantTables) {
    if (!POS_SCHEMA_TABLES.has(t)) continue;
    (snapshot.tables as Record<string, unknown[]>)[t] = queryAll(
      db,
      `SELECT * FROM "${t}" WHERE shop_id = ?`,
      [shopId]
    );
  }
  return JSON.stringify(snapshot, null, 2);
}

export async function restoreFromJsonSnapshot(jsonText: string, actorId?: string): Promise<void> {
  const db = await getSQLiteDb();
  const shopId = requireActiveShopId();
  assertActorHasRole(db, actorId, ['owner'], shopId);

  const parsed = JSON.parse(jsonText) as {
    schema_version?: number;
    tables?: Record<string, Record<string, unknown>[]>;
  };
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !parsed.tables ||
    typeof parsed.tables !== 'object' ||
    !Array.isArray(parsed.tables.shops) ||
    parsed.tables.shops.length !== 1 ||
    !Array.isArray(parsed.tables.products)
  ) {
    throw new Error('Invalid BazarPOS JSON backup file.');
  }

  const backupShopRow = parsed.tables.shops[0];
  if (!backupShopRow || backupShopRow.id !== shopId) {
    throw new Error('Access denied: this JSON backup belongs to another shop and cannot be restored here.');
  }

  const orderedTables = [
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
  ];

  db.run('BEGIN TRANSACTION;');
  try {
    execSql(db, 'DELETE FROM "shops" WHERE id = ?', [shopId]);
    upsertWhitelistedRow(db, 'shops', { ...backupShopRow, id: shopId }, 'INSERT');

    for (const table of orderedTables) {
      if (!POS_SCHEMA_TABLES.has(table)) {
        throw new Error(`Unauthorized table in restore: ${table}`);
      }
      const rows = parsed.tables[table];
      if (rows !== undefined && !Array.isArray(rows)) {
        throw new Error(`Corrupt table data in backup for ${table}.`);
      }
      execSql(db, `DELETE FROM "${table}" WHERE shop_id = ?`, [shopId]);
      for (const row of rows || []) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          throw new Error(`Invalid row object in backup table ${table}.`);
        }
        upsertWhitelistedRow(db, table, { ...row, shop_id: shopId }, 'INSERT');
      }
    }
    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
  await persistDb();
}
