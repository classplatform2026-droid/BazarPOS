export type Language = 'en' | 'bn';

export type UnitType = 'piece' | 'kg' | 'gram' | 'litre' | 'packet' | 'box';

export type UserRole = 'owner' | 'manager' | 'cashier' | 'inventory_clerk';

export type SyncStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export type PaymentMethod = 'cash' | 'bkash' | 'nagad' | 'card' | 'credit' | 'split';

export type PriceTier = 'retail' | 'wholesale';

export type NavSection =
  | 'dashboard'
  | 'pos'
  | 'products'
  | 'barcodes'
  | 'inventory'
  | 'purchases'
  | 'customers'
  | 'expenses'
  | 'returns'
  | 'reports'
  | 'users'
  | 'settings'
  | 'backup'
  | 'sync';

export interface ShopSettings {
  id: string;
  name: string;
  name_bn: string;
  address: string;
  phone: string;
  currency: string;
  tax_rate: number;
  receipt_footer: string;
  thermal_width: '58mm' | '80mm';
  language: Language;
  supabase_url: string;
  supabase_anon_key: string;
  updated_at: string;
}

export interface StaffUser {
  id: string;
  shop_id: string;
  full_name: string;
  username: string;
  role: UserRole;
  pin_hash: string;
  email: string;
  auth_user_id?: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  shop_id: string;
  name: string;
  name_bn: string;
  color_hex: string;
  sort_order: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface Product {
  id: string;
  shop_id: string;
  category_id: string;
  category_name?: string;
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
  has_variants: number;
  is_active: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  // Computed from stock_ledger
  current_stock: number;
  earliest_expiry?: string | null;
}

export interface ProductVariant {
  id: string;
  shop_id: string;
  product_id: string;
  variant_name: string;
  sku: string;
  barcode: string;
  retail_price: number;
  wholesale_price: number;
  cost_price: number;
  unit_multiplier: number;
  unit_label: UnitType;
  updated_at: string;
  deleted_at: string | null;
}

export interface UnitConversion {
  id: string;
  shop_id: string;
  product_id: string;
  from_unit: UnitType;
  to_unit: UnitType;
  multiplier: number;
  price_override: number | null;
}

export interface ProductBatch {
  id: string;
  shop_id: string;
  product_id: string;
  product_name?: string;
  variant_id: string | null;
  batch_number: string;
  expiry_date: string | null;
  cost_price: number;
  initial_qty: number;
  remaining_qty: number;
  supplier_id: string | null;
  received_at: string;
  updated_at: string;
}

export interface StockLedgerEntry {
  id: string;
  shop_id: string;
  product_id: string;
  product_name?: string;
  variant_id: string | null;
  batch_id: string | null;
  movement_type: 'sale' | 'purchase' | 'sale_return' | 'purchase_return' | 'adjustment' | 'opening';
  qty_delta: number;
  unit: UnitType;
  base_qty_delta: number;
  reference_type: string;
  reference_id: string;
  note: string;
  device_id: string;
  created_by: string;
  created_at: string;
}

export interface Customer {
  id: string;
  shop_id: string;
  name: string;
  phone: string;
  address: string;
  credit_limit: number;
  opening_due: number;
  current_due: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface CustomerPayment {
  id: string;
  shop_id: string;
  customer_id: string;
  customer_name?: string;
  sale_id: string | null;
  amount: number;
  payment_method: string;
  note: string;
  device_id: string;
  created_by: string;
  created_at: string;
}

export interface Supplier {
  id: string;
  shop_id: string;
  name: string;
  company: string;
  phone: string;
  address: string;
  current_payable: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface SaleRecord {
  id: string;
  shop_id: string;
  invoice_no: string;
  customer_id: string | null;
  customer_name?: string;
  cashier_id: string;
  cashier_name?: string;
  price_tier: PriceTier;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  total_amount: number;
  paid_amount: number;
  due_amount: number;
  change_amount: number;
  payment_method: PaymentMethod;
  status: 'completed' | 'held' | 'returned' | 'partial_return';
  note: string;
  idempotency_key: string;
  device_id: string;
  sync_status: SyncStatus;
  created_at: string;
  updated_at: string;
  items?: SaleItemRecord[];
}

export interface SaleItemRecord {
  id: string;
  shop_id: string;
  sale_id: string;
  product_id: string;
  variant_id: string | null;
  batch_id: string | null;
  product_name: string;
  unit: UnitType;
  quantity: number;
  base_quantity: number;
  unit_price: number;
  discount_amount: number;
  tax_amount: number;
  total_price: number;
  cost_price: number;
}

export interface PurchaseRecord {
  id: string;
  shop_id: string;
  purchase_no: string;
  supplier_id: string;
  supplier_name?: string;
  total_amount: number;
  paid_amount: number;
  due_amount: number;
  status: 'received' | 'partial' | 'returned';
  note: string;
  idempotency_key: string;
  device_id: string;
  sync_status: SyncStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ReturnRecord {
  id: string;
  shop_id: string;
  return_no: string;
  return_type: 'sale_return' | 'purchase_return';
  reference_id: string;
  party_id: string | null;
  party_name?: string;
  total_amount: number;
  refund_method: string;
  reason: string;
  idempotency_key: string;
  device_id: string;
  sync_status: SyncStatus;
  created_by: string;
  created_at: string;
}

export interface ExpenseRecord {
  id: string;
  shop_id: string;
  category: string;
  title: string;
  amount: number;
  payment_method: string;
  expense_date: string;
  note: string;
  idempotency_key: string;
  device_id: string;
  sync_status: SyncStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface SyncQueueItem {
  id: string;
  shop_id: string;
  entity_table: string;
  entity_id: string;
  operation: 'INSERT' | 'UPDATE' | 'DELETE';
  payload_json: string;
  idempotency_key: string;
  status: SyncStatus;
  retry_count: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface SyncConflict {
  id: string;
  shop_id: string;
  entity_table: string;
  entity_id: string;
  local_payload: string;
  remote_payload: string;
  conflict_reason: string;
  resolution: 'pending' | 'kept_local' | 'accepted_remote' | 'merged';
  resolved_at: string | null;
  created_at: string;
}

export interface CartItem {
  cartKey: string;
  product: Product;
  variant?: ProductVariant | null;
  unit: UnitType;
  unitMultiplier: number; // converts selected unit -> base_unit
  quantity: number;
  unitPrice: number;
  discountPercent: number;
  taxRate: number;
}
