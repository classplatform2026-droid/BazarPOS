-- BazarPOS Supabase PostgreSQL Migration 001
-- Multi-tenant shop isolation with Role-Aware Row Level Security (RLS), idempotency keys, and incremental sync checkpoints

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Shops & Memberships
CREATE TABLE IF NOT EXISTS public.shops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  name_bn TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'BDT',
  tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
  receipt_footer TEXT NOT NULL DEFAULT '',
  thermal_width TEXT NOT NULL DEFAULT '80mm',
  language TEXT NOT NULL DEFAULT 'en',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.shop_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  auth_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','inventory_clerk')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shop_id, auth_user_id)
);

CREATE TABLE IF NOT EXISTS public.devices (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL,
  last_sync_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  username TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','inventory_clerk')),
  pin_hash TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  auth_user_id UUID,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Catalog & Multi-Unit Inventory
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_bn TEXT NOT NULL DEFAULT '',
  color_hex TEXT NOT NULL DEFAULT '#059669',
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  category_id UUID NOT NULL,
  name TEXT NOT NULL,
  name_bn TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL,
  barcode TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  allow_fractional INTEGER NOT NULL DEFAULT 0,
  cost_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  retail_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  wholesale_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  wholesale_min_qty NUMERIC(12,3) NOT NULL DEFAULT 10,
  tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
  discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  low_stock_threshold NUMERIC(12,3) NOT NULL DEFAULT 5,
  has_variants INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.product_variants (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  variant_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  barcode TEXT NOT NULL,
  retail_price NUMERIC(12,2) NOT NULL,
  wholesale_price NUMERIC(12,2) NOT NULL,
  cost_price NUMERIC(12,2) NOT NULL,
  unit_multiplier NUMERIC(12,4) NOT NULL DEFAULT 1,
  unit_label TEXT NOT NULL DEFAULT 'piece',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.product_unit_conversions (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  from_unit TEXT NOT NULL,
  to_unit TEXT NOT NULL,
  multiplier NUMERIC(12,4) NOT NULL,
  price_override NUMERIC(12,2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.product_batches (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  variant_id UUID,
  batch_number TEXT NOT NULL,
  expiry_date DATE,
  cost_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  initial_qty NUMERIC(12,4) NOT NULL DEFAULT 0,
  remaining_qty NUMERIC(12,4) NOT NULL DEFAULT 0,
  supplier_id UUID,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Immutable Stock Movement Ledger
CREATE TABLE IF NOT EXISTS public.stock_ledger (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  variant_id UUID,
  batch_id UUID,
  movement_type TEXT NOT NULL,
  qty_delta NUMERIC(12,4) NOT NULL,
  unit TEXT NOT NULL,
  base_qty_delta NUMERIC(12,4) NOT NULL,
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  device_id UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Parties & Transactions with Idempotency Keys
CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  credit_limit NUMERIC(12,2) NOT NULL DEFAULT 0,
  opening_due NUMERIC(12,2) NOT NULL DEFAULT 0,
  current_due NUMERIC(12,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.customer_payments (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL,
  sale_id UUID,
  amount NUMERIC(12,2) NOT NULL,
  payment_method TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  device_id UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.suppliers (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  current_payable NUMERIC(12,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.sales (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  invoice_no TEXT NOT NULL,
  customer_id UUID,
  cashier_id UUID NOT NULL,
  price_tier TEXT NOT NULL DEFAULT 'retail',
  subtotal NUMERIC(12,2) NOT NULL,
  discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(12,2) NOT NULL,
  paid_amount NUMERIC(12,2) NOT NULL,
  due_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  change_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  note TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE NOT NULL,
  device_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sale_items (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  sale_id UUID NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  variant_id UUID,
  batch_id UUID,
  product_name TEXT NOT NULL,
  unit TEXT NOT NULL,
  quantity NUMERIC(12,4) NOT NULL,
  base_quantity NUMERIC(12,4) NOT NULL,
  unit_price NUMERIC(12,2) NOT NULL,
  discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_price NUMERIC(12,2) NOT NULL,
  cost_price NUMERIC(12,4) NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.purchases (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  purchase_no TEXT NOT NULL,
  supplier_id UUID NOT NULL,
  total_amount NUMERIC(12,2) NOT NULL,
  paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  due_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'received',
  note TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE NOT NULL,
  device_id UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.purchase_items (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  purchase_id UUID NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  variant_id UUID,
  batch_number TEXT NOT NULL,
  expiry_date DATE,
  unit TEXT NOT NULL,
  quantity NUMERIC(12,4) NOT NULL,
  base_quantity NUMERIC(12,4) NOT NULL,
  unit_cost NUMERIC(12,2) NOT NULL,
  total_cost NUMERIC(12,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.returns (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  return_no TEXT NOT NULL,
  return_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  party_id UUID,
  total_amount NUMERIC(12,2) NOT NULL,
  refund_method TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE NOT NULL,
  device_id UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.return_items (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  return_id UUID NOT NULL REFERENCES public.returns(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  variant_id UUID,
  batch_id UUID,
  quantity NUMERIC(12,4) NOT NULL,
  unit TEXT NOT NULL,
  unit_price NUMERIC(12,2) NOT NULL,
  total_price NUMERIC(12,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY,
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  payment_method TEXT NOT NULL,
  expense_date DATE NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE NOT NULL,
  device_id UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Incremental Sync Indexes
CREATE INDEX IF NOT EXISTS idx_products_shop_updated ON public.products(shop_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_sales_shop_updated ON public.sales(shop_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_customers_shop_updated ON public.customers(shop_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_stock_ledger_shop_created ON public.stock_ledger(shop_id, created_at);
CREATE INDEX IF NOT EXISTS idx_batches_shop_updated ON public.product_batches(shop_id, updated_at);

-- 5. Helper Functions for Role-Aware RLS Shop Isolation
CREATE OR REPLACE FUNCTION public.user_has_shop_access(target_shop_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.shop_memberships m
    WHERE m.shop_id = target_shop_id
      AND m.auth_user_id = auth.uid()
      AND m.is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.user_has_shop_role(target_shop_id UUID, allowed_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.shop_memberships m
    WHERE m.shop_id = target_shop_id
      AND m.auth_user_id = auth.uid()
      AND m.is_active = TRUE
      AND m.role = ANY(allowed_roles)
  );
$$;

-- Enable RLS across all tenant tables
ALTER TABLE public.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_unit_conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

-- Memberships (read own, self-bootstrap owner for new shop, manage by owner)
CREATE POLICY "Users view own memberships" ON public.shop_memberships
  FOR SELECT USING (auth_user_id = auth.uid() OR public.user_has_shop_role(shop_id, ARRAY['owner']));

CREATE POLICY "Owner self-claim new shop membership" ON public.shop_memberships
  FOR INSERT WITH CHECK (
    auth_user_id = auth.uid()
    AND role = 'owner'
    AND NOT EXISTS (
      SELECT 1 FROM public.shop_memberships existing_m WHERE existing_m.shop_id = shop_memberships.shop_id
    )
  );

CREATE POLICY "Owners manage memberships" ON public.shop_memberships
  FOR ALL USING (public.user_has_shop_role(shop_id, ARRAY['owner']))
  WITH CHECK (public.user_has_shop_role(shop_id, ARRAY['owner']));

-- Shops (authenticated user can create own shop; shop staff can read; owner/manager can update)
CREATE POLICY "Authenticated create own shop" ON public.shops
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "Shop read" ON public.shops
  FOR SELECT USING (public.user_has_shop_access(id));
CREATE POLICY "Shop admin update" ON public.shops
  FOR UPDATE USING (public.user_has_shop_role(id, ARRAY['owner','manager']))
  WITH CHECK (public.user_has_shop_role(id, ARRAY['owner','manager']));

-- Users (all shop staff can read active roster; only owner manages staff accounts)
CREATE POLICY "Users read" ON public.users
  FOR SELECT USING (public.user_has_shop_access(shop_id));
CREATE POLICY "Users owner write" ON public.users
  FOR ALL USING (public.user_has_shop_role(shop_id, ARRAY['owner']))
  WITH CHECK (public.user_has_shop_role(shop_id, ARRAY['owner']));

-- Devices (all shop members can register/update terminal devices)
CREATE POLICY "Devices access" ON public.devices
  FOR ALL USING (public.user_has_shop_access(shop_id))
  WITH CHECK (public.user_has_shop_access(shop_id));

-- Immutable Financial & Stock Ledgers (Select + Insert only, never Update/Delete)
CREATE POLICY "Stock ledger read" ON public.stock_ledger
  FOR SELECT USING (public.user_has_shop_access(shop_id));
CREATE POLICY "Stock ledger append" ON public.stock_ledger
  FOR INSERT WITH CHECK (public.user_has_shop_access(shop_id));

CREATE POLICY "Customer payments read" ON public.customer_payments
  FOR SELECT USING (public.user_has_shop_access(shop_id));
CREATE POLICY "Customer payments write" ON public.customer_payments
  FOR INSERT WITH CHECK (public.user_has_shop_role(shop_id, ARRAY['owner','manager','cashier']));

-- Catalog & Inventory (read all; write by owner/manager/inventory_clerk, batches updatable on checkout)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['categories','products','product_variants','product_unit_conversions']
  LOOP
    EXECUTE format('CREATE POLICY "%s_read" ON public.%I FOR SELECT USING (public.user_has_shop_access(shop_id));', tbl, tbl);
    EXECUTE format('CREATE POLICY "%s_write" ON public.%I FOR ALL USING (public.user_has_shop_role(shop_id, ARRAY[''owner'',''manager'',''inventory_clerk''])) WITH CHECK (public.user_has_shop_role(shop_id, ARRAY[''owner'',''manager'',''inventory_clerk'']));', tbl, tbl);
  END LOOP;
END $$;

CREATE POLICY "Batches read" ON public.product_batches
  FOR SELECT USING (public.user_has_shop_access(shop_id));
CREATE POLICY "Batches insert update" ON public.product_batches
  FOR INSERT WITH CHECK (public.user_has_shop_role(shop_id, ARRAY['owner','manager','inventory_clerk']));
CREATE POLICY "Batches update" ON public.product_batches
  FOR UPDATE USING (public.user_has_shop_access(shop_id))
  WITH CHECK (public.user_has_shop_access(shop_id));

-- Sales, Customers & Returns (owner, manager, cashier)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['customers','sales','sale_items','returns','return_items']
  LOOP
    EXECUTE format('CREATE POLICY "%s_read" ON public.%I FOR SELECT USING (public.user_has_shop_access(shop_id));', tbl, tbl);
    EXECUTE format('CREATE POLICY "%s_write" ON public.%I FOR ALL USING (public.user_has_shop_role(shop_id, ARRAY[''owner'',''manager'',''cashier''])) WITH CHECK (public.user_has_shop_role(shop_id, ARRAY[''owner'',''manager'',''cashier'']));', tbl, tbl);
  END LOOP;
END $$;

-- Purchases & Suppliers (owner, manager, inventory_clerk)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['suppliers','purchases','purchase_items']
  LOOP
    EXECUTE format('CREATE POLICY "%s_read" ON public.%I FOR SELECT USING (public.user_has_shop_access(shop_id));', tbl, tbl);
    EXECUTE format('CREATE POLICY "%s_write" ON public.%I FOR ALL USING (public.user_has_shop_role(shop_id, ARRAY[''owner'',''manager'',''inventory_clerk''])) WITH CHECK (public.user_has_shop_role(shop_id, ARRAY[''owner'',''manager'',''inventory_clerk'']));', tbl, tbl);
  END LOOP;
END $$;

-- Expenses (owner, manager only)
CREATE POLICY "Expenses read write" ON public.expenses
  FOR ALL USING (public.user_has_shop_role(shop_id, ARRAY['owner','manager']))
  WITH CHECK (public.user_has_shop_role(shop_id, ARRAY['owner','manager']));
