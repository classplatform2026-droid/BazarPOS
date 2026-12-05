import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  FileText,
  PauseCircle,
  PlayCircle,
  Printer,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Trash2,
  Vault,
} from 'lucide-react';
import {
  completePosSale,
  listCategories,
  listCustomers,
  listProducts,
  listProductVariants,
  listSales,
  listUnitConversions,
  resumeOrDeleteHeldSale,
} from '../db/posRepository';
import { attachHidBarcodeListener } from '../hardware/barcodeUtils';
import { exportSalePdfInvoice } from '../hardware/pdfInvoice';
import { kickCashDrawer, printThermalReceipt } from '../hardware/thermalPrinter';
import { formatBDT, formatUnitLabel, t } from '../i18n/translations';
import { runBidirectionalSync } from '../sync/syncEngine';
import {
  CartItem,
  Category,
  Customer,
  Language,
  PaymentMethod,
  PriceTier,
  Product,
  ProductVariant,
  SaleRecord,
  ShopSettings,
  StaffUser,
  UnitConversion,
  UnitType,
} from '../types/pos';
import { CameraScannerModal } from './CameraScannerModal';

interface PosBillingModuleProps {
  lang: Language;
  shop: ShopSettings;
  currentUser: StaffUser;
  onDataChanged: () => void;
}

const ProductTile = React.memo<{
  product: Product;
  variants: ProductVariant[];
  lang: Language;
  priceTier: PriceTier;
  onAddProduct: (p: Product, v?: ProductVariant | null) => void;
}>(({ product, variants, lang, priceTier, onAddProduct }) => {
  const displayPrice = priceTier === 'wholesale' ? product.wholesale_price : product.retail_price;
  const low = product.current_stock <= product.low_stock_threshold;

  return (
    <div className="flex flex-col justify-between rounded-xl border border-neutral-200/90 bg-white p-4 transition-colors hover:border-neutral-400">
      <button
        type="button"
        onClick={() => onAddProduct(product)}
        className="flex flex-1 flex-col justify-between text-left focus:outline-none"
      >
        <div className="line-clamp-2 text-[14px] font-medium leading-snug text-neutral-900">
          {lang === 'bn' && product.name_bn ? product.name_bn : product.name}
        </div>

        <div className="mt-4 flex items-baseline justify-between gap-2">
          <div>
            <span className="font-mono text-[15px] font-semibold tabular-nums text-neutral-950">
              {formatBDT(displayPrice)}
            </span>
            <span className="ml-1 text-[11px] text-neutral-400">
              /{formatUnitLabel(product.base_unit, lang)}
            </span>
          </div>
          <span
            className={`font-mono text-[11px] tabular-nums ${
              low ? 'font-medium text-red-600' : 'text-neutral-400'
            }`}
          >
            {product.current_stock}
          </span>
        </div>
      </button>

      {variants.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1 border-t border-neutral-100 pt-2">
          {variants.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => onAddProduct(product, v)}
              className="rounded border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-900 hover:text-white"
            >
              {v.variant_name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

ProductTile.displayName = 'ProductTile';

export const PosBillingModule: React.FC<PosBillingModuleProps> = ({
  lang,
  shop,
  currentUser,
  onDataChanged,
}) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [conversions, setConversions] = useState<UnitConversion[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [heldSales, setHeldSales] = useState<SaleRecord[]>([]);

  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [priceTier, setPriceTier] = useState<PriceTier>('retail');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [orderDiscount, setOrderDiscount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paidAmountInput, setPaidAmountInput] = useState<string>('');
  const [showOrderOptions, setShowOrderOptions] = useState(false);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [completedSale, setCompletedSale] = useState<SaleRecord | null>(null);
  const [feedback, setFeedback] = useState<{ msg: string; isError?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const loadPosData = useCallback(async () => {
    const [prods, cats, vars, convs, custs, allSales] = await Promise.all([
      listProducts(),
      listCategories(),
      listProductVariants(),
      listUnitConversions(),
      listCustomers(),
      listSales(40),
    ]);
    setProducts(prods.filter((p) => p.is_active === 1));
    setCategories(cats);
    setVariants(vars);
    setConversions(convs);
    setCustomers(custs);
    if (!selectedCustomerId && custs.length > 0) {
      setSelectedCustomerId(custs[0].id);
    }
    setHeldSales(allSales.filter((s) => s.status === 'held'));
  }, [selectedCustomerId]);

  useEffect(() => {
    void loadPosData();
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, [loadPosData]);

  const showNotice = useCallback((msg: string, isError = false) => {
    setFeedback({ msg, isError });
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setFeedback(null), 3500);
  }, []);

  const variantsByProduct = useMemo(() => {
    const map = new Map<string, ProductVariant[]>();
    for (const v of variants) {
      const arr = map.get(v.product_id) || [];
      arr.push(v);
      map.set(v.product_id, arr);
    }
    return map;
  }, [variants]);

  const conversionsByProduct = useMemo(() => {
    const map = new Map<string, UnitConversion[]>();
    for (const c of conversions) {
      const arr = map.get(c.product_id) || [];
      arr.push(c);
      map.set(c.product_id, arr);
    }
    return map;
  }, [conversions]);

  const resolveCartItemPrice = useCallback(
    (
      product: Product,
      variant: ProductVariant | null | undefined,
      unit: UnitType,
      unitMultiplier: number,
      qty: number,
      tier: PriceTier
    ): number => {
      const conv = (conversionsByProduct.get(product.id) || []).find((c) => c.from_unit === unit);
      const qualifiesWholesale =
        tier === 'wholesale' ||
        (!variant && product.wholesale_min_qty > 0 && qty * unitMultiplier >= product.wholesale_min_qty);

      if (conv && conv.price_override != null && !qualifiesWholesale) {
        return conv.price_override;
      }
      if (variant) {
        return qualifiesWholesale ? variant.wholesale_price : variant.retail_price;
      }
      const perBaseUnit = qualifiesWholesale ? product.wholesale_price : product.retail_price;
      return Number((perBaseUnit * unitMultiplier).toFixed(2));
    },
    [conversionsByProduct]
  );

  const addProductToCart = useCallback(
    (product: Product, variant?: ProductVariant | null) => {
      const unit: UnitType = variant ? variant.unit_label : product.base_unit;
      const mult = variant ? variant.unit_multiplier : 1;
      const cartKey = `${product.id}::${variant?.id || 'base'}::${unit}`;

      setCart((prev) => {
        const existing = prev.find((i) => i.cartKey === cartKey);
        if (existing) {
          const nextQty = existing.quantity + 1;
          const nextPrice = resolveCartItemPrice(
            product,
            variant,
            existing.unit,
            existing.unitMultiplier,
            nextQty,
            priceTier
          );
          return prev.map((i) =>
            i.cartKey === cartKey ? { ...i, quantity: nextQty, unitPrice: nextPrice } : i
          );
        }
        const initialPrice = resolveCartItemPrice(product, variant, unit, mult, 1, priceTier);
        return [
          ...prev,
          {
            cartKey,
            product,
            variant: variant || null,
            unit,
            unitMultiplier: mult,
            quantity: 1,
            unitPrice: initialPrice,
            discountPercent: product.discount_percent || 0,
            taxRate: product.tax_rate || shop.tax_rate || 0,
          },
        ];
      });
    },
    [priceTier, resolveCartItemPrice, shop.tax_rate]
  );

  const updateCartItemQuantity = useCallback(
    (cartKey: string, nextQty: number) => {
      setCart((prev) =>
        prev
          .map((item) => {
            if (item.cartKey !== cartKey) return item;
            if (nextQty <= 0) return { ...item, quantity: 0 };
            const nextPrice = resolveCartItemPrice(
              item.product,
              item.variant,
              item.unit,
              item.unitMultiplier,
              nextQty,
              priceTier
            );
            return { ...item, quantity: nextQty, unitPrice: nextPrice };
          })
          .filter((item) => item.quantity > 0)
      );
    },
    [priceTier, resolveCartItemPrice]
  );

  const handleBarcodeMatch = useCallback(
    (code: string) => {
      const trimmed = code.trim();
      if (!trimmed) return;
      const matchedVariant = variants.find((v) => v.barcode === trimmed || v.sku === trimmed);
      if (matchedVariant) {
        const parent = products.find((p) => p.id === matchedVariant.product_id);
        if (parent) {
          addProductToCart(parent, matchedVariant);
          showNotice(`Added ${parent.name} (${matchedVariant.variant_name})`);
          return;
        }
      }
      const matchedProduct = products.find((p) => p.barcode === trimmed || p.sku === trimmed);
      if (matchedProduct) {
        addProductToCart(matchedProduct);
        showNotice(`Added ${matchedProduct.name}`);
      } else {
        showNotice(`Barcode "${trimmed}" not found`, true);
      }
    },
    [addProductToCart, products, showNotice, variants]
  );

  useEffect(() => {
    return attachHidBarcodeListener((scanned) => {
      handleBarcodeMatch(scanned);
    });
  }, [handleBarcodeMatch]);

  useEffect(() => {
    setCart((prev) =>
      prev.map((item) => ({
        ...item,
        unitPrice: resolveCartItemPrice(
          item.product,
          item.variant,
          item.unit,
          item.unitMultiplier,
          item.quantity,
          priceTier
        ),
      }))
    );
  }, [priceTier, resolveCartItemPrice]);

  const totals = useMemo(() => {
    let subtotal = 0;
    let tax = 0;
    for (const item of cart) {
      const gross = item.quantity * item.unitPrice;
      const lineDisc = (gross * item.discountPercent) / 100;
      const net = Math.max(0, gross - lineDisc);
      const lineTax = (net * item.taxRate) / 100;
      subtotal += net;
      tax += lineTax;
    }
    const clampedDisc = Math.min(orderDiscount, subtotal + tax);
    const grandTotal = Number(Math.max(0, subtotal - clampedDisc + tax).toFixed(2));
    const paid =
      paymentMethod === 'credit'
        ? 0
        : paidAmountInput === ''
          ? grandTotal
          : Math.max(0, Number(paidAmountInput) || 0);
    const due = Number(Math.max(0, grandTotal - paid).toFixed(2));
    const change = Number(Math.max(0, paid - grandTotal).toFixed(2));
    return { subtotal, tax, grandTotal, paid, due, change };
  }, [cart, orderDiscount, paidAmountInput, paymentMethod]);

  const handleCheckout = useCallback(
    async (status: 'completed' | 'held') => {
      if (busy) return;
      if (cart.length === 0) {
        showNotice('Add items to start a bill.', true);
        return;
      }
      if (status === 'completed' && totals.due > 0) {
        const cust = customers.find((c) => c.id === selectedCustomerId);
        if (!cust || cust.name.toLowerCase().includes('walk-in')) {
          setShowOrderOptions(true);
          showNotice('Please select a customer to record Credit / Due.', true);
          return;
        }
        if (cust.credit_limit > 0 && cust.current_due + totals.due > cust.credit_limit) {
          showNotice(`Credit limit (${formatBDT(cust.credit_limit)}) exceeded for ${cust.name}.`, true);
          return;
        }
      }

      setBusy(true);
      try {
        const sale = await completePosSale({
          customer_id: selectedCustomerId || null,
          cashier_id: currentUser.id,
          price_tier: priceTier,
          discount_amount: orderDiscount,
          paid_amount: status === 'held' ? 0 : totals.paid,
          payment_method: paymentMethod,
          status,
          note: '',
          items: cart.map((c) => {
            const gross = c.quantity * c.unitPrice;
            const lineDisc = (gross * c.discountPercent) / 100;
            return {
              product_id: c.product.id,
              variant_id: c.variant?.id || null,
              product_name: c.variant ? `${c.product.name} (${c.variant.variant_name})` : c.product.name,
              unit: c.unit,
              unit_multiplier: c.unitMultiplier,
              quantity: c.quantity,
              unit_price: c.unitPrice,
              discount_amount: lineDisc,
              tax_rate: c.taxRate,
              cost_price: c.variant ? c.variant.cost_price : c.product.cost_price,
            };
          }),
        });

        setCart([]);
        setOrderDiscount(0);
        setPaidAmountInput('');
        setPaymentMethod('cash');
        setMobileCartOpen(false);
        await loadPosData();
        onDataChanged();

        if (status === 'completed') {
          setCompletedSale(sale);
          void runBidirectionalSync();
        } else {
          showNotice(`Bill ${sale.invoice_no} held.`);
        }
      } catch (err) {
        showNotice(err instanceof Error ? err.message : 'Checkout failed. Please retry.', true);
      } finally {
        setBusy(false);
      }
    },
    [
      busy,
      cart,
      currentUser.id,
      customers,
      loadPosData,
      onDataChanged,
      orderDiscount,
      paymentMethod,
      priceTier,
      selectedCustomerId,
      showNotice,
      totals.due,
      totals.paid,
    ]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (scannerOpen || completedSale) return;
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F8') {
        e.preventDefault();
        void handleCheckout('held');
      } else if (e.key === 'F9') {
        e.preventDefault();
        void handleCheckout('completed');
      } else if (e.key === 'F10') {
        e.preventDefault();
        void kickCashDrawer().then((msg) => showNotice(msg));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [completedSale, handleCheckout, scannerOpen, showNotice]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'all' && p.category_id !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.name_bn.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q)
      );
    });
  }, [products, searchQuery, selectedCategory]);

  const getAvailableUnitsForProduct = useCallback(
    (product: Product): { unit: UnitType; mult: number; override: number | null }[] => {
      const base = [{ unit: product.base_unit, mult: 1, override: null as number | null }];
      const extra = (conversionsByProduct.get(product.id) || []).map((c) => ({
        unit: c.from_unit,
        mult: c.multiplier,
        override: c.price_override,
      }));
      const seen = new Set<UnitType>([product.base_unit]);
      for (const e of extra) {
        if (!seen.has(e.unit)) {
          seen.add(e.unit);
          base.push(e);
        }
      }
      return base;
    },
    [conversionsByProduct]
  );

  const handleChangeCartUnit = (cartKey: string, nextUnit: UnitType) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.cartKey !== cartKey) return item;
        const opts = getAvailableUnitsForProduct(item.product);
        const picked = opts.find((o) => o.unit === nextUnit) || opts[0];
        const nextPrice = resolveCartItemPrice(
          item.product,
          item.variant,
          picked.unit,
          picked.mult,
          item.quantity,
          priceTier
        );
        return {
          ...item,
          unit: picked.unit,
          unitMultiplier: picked.mult,
          unitPrice: nextPrice,
        };
      })
    );
  };

  const handleResumeHeld = async (saleId: string) => {
    const held = await resumeOrDeleteHeldSale(saleId);
    if (!held || !held.items) return;
    const restored: CartItem[] = [];
    for (const si of held.items) {
      const prod = products.find((p) => p.id === si.product_id);
      if (!prod) continue;
      const restoredVariant = si.variant_id ? variants.find((v) => v.id === si.variant_id) || null : null;
      const gross = Math.max(0.0001, si.quantity * si.unit_price);
      const discPct = si.discount_amount > 0 ? Number(((si.discount_amount / gross) * 100).toFixed(2)) : 0;
      restored.push({
        cartKey: `${prod.id}::${si.variant_id || 'base'}::${si.unit}`,
        product: prod,
        variant: restoredVariant,
        unit: si.unit,
        unitMultiplier: si.base_quantity / Math.max(0.0001, si.quantity),
        quantity: si.quantity,
        unitPrice: si.unit_price,
        discountPercent: discPct,
        taxRate: prod.tax_rate || shop.tax_rate || 0,
      });
    }
    setCart(restored);
    setPriceTier(held.price_tier);
    setOrderDiscount(held.discount_amount || 0);
    if (held.customer_id) setSelectedCustomerId(held.customer_id);
    await loadPosData();
    showNotice(`Resumed ${held.invoice_no}`);
  };

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId);

  const renderCartPanel = () => (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white">
      {/* Minimal Cart Top Bar */}
      <div className="shrink-0 border-b border-neutral-100 px-4 py-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-md bg-neutral-100 p-0.5">
            <button
              type="button"
              onClick={() => setPriceTier('retail')}
              className={`rounded-sm px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                priceTier === 'retail' ? 'bg-white text-neutral-950 shadow-2xs' : 'text-neutral-500'
              }`}
            >
              {t('retail', lang)}
            </button>
            <button
              type="button"
              onClick={() => setPriceTier('wholesale')}
              className={`rounded-sm px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                priceTier === 'wholesale' ? 'bg-white text-neutral-950 shadow-2xs' : 'text-neutral-500'
              }`}
            >
              {t('wholesale', lang)}
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowOrderOptions((v) => !v)}
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium whitespace-nowrap ${
                showOrderOptions || orderDiscount > 0
                  ? 'border-neutral-900 bg-neutral-900 text-white'
                  : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50'
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" />
              {selectedCustomer && !selectedCustomer.name.toLowerCase().includes('walk-in')
                ? selectedCustomer.name.split(' ')[0]
                : lang === 'bn'
                  ? 'ক্রেতা / ছাড়'
                  : 'Customer / Disc'}
            </button>

            <button
              type="button"
              onClick={() => void kickCashDrawer().then((m) => showNotice(m))}
              title={t('openDrawer', lang)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900"
            >
              <Vault className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {(showOrderOptions || paymentMethod === 'credit') && (
          <div className="grid grid-cols-3 gap-2 pt-1">
            <select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="col-span-2 h-8 rounded-md border border-neutral-200 bg-white px-2 text-xs text-neutral-800 focus:border-neutral-900 focus:outline-none"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.current_due > 0 ? `(Due ${formatBDT(c.current_due)})` : ''}
                </option>
              ))}
            </select>
            <input
              type="number"
              min="0"
              value={orderDiscount || ''}
              onChange={(e) => setOrderDiscount(Math.max(0, Number(e.target.value) || 0))}
              placeholder="Disc ৳"
              className="h-8 rounded-md border border-neutral-200 bg-white px-2 font-mono text-xs tabular-nums text-neutral-900 focus:border-neutral-900 focus:outline-none"
            />
          </div>
        )}

        {heldSales.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pt-0.5">
            <span className="shrink-0 text-[11px] text-neutral-400">Held:</span>
            {heldSales.map((hs) => (
              <button
                key={hs.id}
                type="button"
                onClick={() => void handleResumeHeld(hs.id)}
                className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-200 bg-amber-50/70 px-2 py-0.5 text-[11px] font-medium text-amber-800"
              >
                <PlayCircle className="h-3 w-3" />
                {hs.invoice_no}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Cart Items List */}
      <div className="min-h-0 flex-1 divide-y divide-neutral-100 overflow-y-auto px-4">
        {cart.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center text-center text-xs text-neutral-400">
            <ShoppingCart className="mb-2 h-6 w-6 text-neutral-300" />
            <span>{lang === 'bn' ? 'পণ্য নির্বাচন করুন বা বারকোড স্ক্যান করুন' : 'Tap any item to start a bill'}</span>
          </div>
        ) : (
          cart.map((item) => {
            const unitOpts = getAvailableUnitsForProduct(item.product);
            const lineTotal =
              Math.max(0, item.quantity * item.unitPrice * (1 - item.discountPercent / 100)) *
              (1 + item.taxRate / 100);
            const exceedsStock = item.quantity * item.unitMultiplier > item.product.current_stock;
            return (
              <div key={item.cartKey} className="py-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-neutral-900">
                      {lang === 'bn' && item.product.name_bn ? item.product.name_bn : item.product.name}
                    </div>
                    <div className="font-mono text-[11px] tabular-nums text-neutral-400">
                      {formatBDT(item.unitPrice)} / {formatUnitLabel(item.unit, lang)}
                      {exceedsStock && (
                        <span className="ml-1.5 text-amber-600">
                          ({lang === 'bn' ? 'স্টকের বেশি' : 'Exceeds stock'})
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono text-[13px] font-semibold tabular-nums text-neutral-950">
                      {formatBDT(lineTotal)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCart((p) => p.filter((x) => x.cartKey !== item.cartKey))}
                      className="rounded p-1 text-neutral-300 hover:text-red-600"
                      aria-label="Remove item"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center rounded-md border border-neutral-200 bg-neutral-50">
                    <button
                      type="button"
                      onClick={() =>
                        updateCartItemQuantity(
                          item.cartKey,
                          Number(Math.max(0, item.quantity - (item.product.allow_fractional ? 0.25 : 1)).toFixed(3))
                        )
                      }
                      className="h-7 w-7 text-xs font-medium text-neutral-700 hover:bg-neutral-200/70"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      step={item.product.allow_fractional ? '0.05' : '1'}
                      min="0.01"
                      value={item.quantity}
                      onChange={(e) => {
                        const v = Math.max(0.001, Number(e.target.value) || 0.001);
                        updateCartItemQuantity(item.cartKey, v);
                      }}
                      className="h-7 w-14 bg-transparent text-center font-mono text-xs font-medium tabular-nums text-neutral-950 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateCartItemQuantity(
                          item.cartKey,
                          Number((item.quantity + (item.product.allow_fractional ? 0.25 : 1)).toFixed(3))
                        )
                      }
                      className="h-7 w-7 text-xs font-medium text-neutral-700 hover:bg-neutral-200/70"
                    >
                      +
                    </button>
                  </div>

                  {!item.variant && (
                    <select
                      value={item.unit}
                      onChange={(e) => handleChangeCartUnit(item.cartKey, e.target.value as UnitType)}
                      className="h-7 rounded-md border border-neutral-200 bg-white px-2 text-xs text-neutral-700"
                    >
                      {unitOpts.map((u) => (
                        <option key={u.unit} value={u.unit}>
                          {formatUnitLabel(u.unit, lang)}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Effortless Quick-Pay Footer */}
      <div className="shrink-0 border-t border-neutral-200 bg-neutral-50/70 p-4 space-y-3">
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-medium text-neutral-500">{t('total', lang)}</span>
          <span className="font-mono text-2xl font-bold tracking-tight tabular-nums text-neutral-950">
            {formatBDT(totals.grandTotal)}
          </span>
        </div>

        {/* Payment Method Tabs */}
        <div className="grid grid-cols-5 gap-1">
          {(['cash', 'bkash', 'nagad', 'card', 'credit'] as const).map((pm) => (
            <button
              key={pm}
              type="button"
              onClick={() => {
                setPaymentMethod(pm);
                if (pm === 'credit') setShowOrderOptions(true);
              }}
              className={`h-8 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                paymentMethod === pm
                  ? 'bg-neutral-950 text-white'
                  : 'border border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-100'
              }`}
            >
              {t(pm, lang)}
            </button>
          ))}
        </div>

        {/* Quick Cash Input + Presets */}
        {paymentMethod !== 'credit' && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min="0"
                value={paidAmountInput}
                onChange={(e) => setPaidAmountInput(e.target.value)}
                placeholder={`${t('paid', lang)}: ${totals.grandTotal.toFixed(0)}`}
                className="h-9 flex-1 rounded-md border border-neutral-200 bg-white px-2.5 font-mono text-xs tabular-nums text-neutral-900 focus:border-neutral-900 focus:outline-none"
              />
              {[100, 500, 1000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setPaidAmountInput(String(amt))}
                  className="h-9 rounded-md border border-neutral-200 bg-white px-2.5 font-mono text-[11px] font-medium text-neutral-700 hover:bg-neutral-100"
                >
                  ৳{amt}
                </button>
              ))}
            </div>
            {(totals.change > 0 || totals.due > 0) && (
              <div className="flex justify-between text-xs">
                <span className="text-neutral-500">{totals.due > 0 ? t('due', lang) : t('change', lang)}</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    totals.due > 0 ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {formatBDT(totals.due > 0 ? totals.due : totals.change)}
                </span>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-4 gap-2 pt-0.5">
          <button
            type="button"
            disabled={busy || cart.length === 0}
            onClick={() => void handleCheckout('held')}
            className="inline-flex h-11 items-center justify-center rounded-lg border border-neutral-200 bg-white text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
            title={t('holdBill', lang)}
          >
            <PauseCircle className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={busy || cart.length === 0}
            onClick={() => void handleCheckout('completed')}
            className="col-span-3 inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-40"
          >
            <CheckCircle2 className="h-4 w-4" />
            {busy ? (lang === 'bn' ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : t('checkout', lang)}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative">
      {feedback && (
        <div
          className={`mb-3 rounded-lg border px-3.5 py-2 text-xs font-medium ${
            feedback.isError
              ? 'border-red-200 bg-red-50 text-red-700'
              : 'border-neutral-200 bg-white text-neutral-800'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Catalog */}
        <div className="space-y-4 lg:col-span-7 xl:col-span-8">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
              <input
                ref={searchInputRef}
                data-barcode-input="true"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchQuery.trim()) {
                    const exact =
                      products.find((p) => p.barcode === searchQuery.trim() || p.sku === searchQuery.trim()) ||
                      variants.find((v) => v.barcode === searchQuery.trim() || v.sku === searchQuery.trim());
                    if (exact) {
                      handleBarcodeMatch(searchQuery.trim());
                      setSearchQuery('');
                    }
                  }
                }}
                placeholder={t('searchBarcodePlaceholder', lang)}
                className="h-11 w-full rounded-xl border border-neutral-200 bg-white pl-10 pr-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap"
            >
              <Camera className="h-4 w-4 text-neutral-500" />
              <span className="hidden sm:inline">Scan</span>
            </button>
          </div>

          {/* Clean Horizontal Category Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`h-8 shrink-0 rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedCategory === 'all'
                  ? 'bg-neutral-950 text-white'
                  : 'bg-white text-neutral-600 border border-neutral-200 hover:text-neutral-950'
              }`}
            >
              {lang === 'bn' ? 'সব পণ্য' : 'All'}
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`h-8 shrink-0 rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                  selectedCategory === cat.id
                    ? 'bg-neutral-950 text-white'
                    : 'bg-white text-neutral-600 border border-neutral-200 hover:text-neutral-950'
                }`}
              >
                {lang === 'bn' && cat.name_bn ? cat.name_bn : cat.name}
              </button>
            ))}
          </div>

          {/* Ultra-Clean 2-Data-Point Product Tiles */}
          {filteredProducts.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 bg-white p-10 text-center text-xs text-neutral-400">
              {lang === 'bn' ? 'কোনো পণ্য পাওয়া যায়নি।' : 'No matching products found.'}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {filteredProducts.map((product) => (
                <ProductTile
                  key={product.id}
                  product={product}
                  variants={variantsByProduct.get(product.id) || []}
                  lang={lang}
                  priceTier={priceTier}
                  onAddProduct={addProductToCart}
                />
              ))}
            </div>
          )}
        </div>

        {/* Desktop Right Cart */}
        <div className="hidden lg:block lg:col-span-5 xl:col-span-4">
          <div className="sticky top-[76px] h-[calc(100vh-96px)]">
            {renderCartPanel()}
          </div>
        </div>
      </div>

      {/* Mobile Floating Cart Bar */}
      <div className="fixed bottom-16 left-3 right-3 z-30 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileCartOpen(true)}
          className="flex h-12 w-full items-center justify-between rounded-xl bg-neutral-950 px-4 text-white shadow-lg"
        >
          <span className="inline-flex items-center gap-2 text-xs font-medium">
            <ShoppingCart className="h-4 w-4 text-emerald-400" />
            {cart.length} {lang === 'bn' ? 'টি পণ্য' : 'items'}
          </span>
          <span className="font-mono text-sm font-semibold tabular-nums">
            {formatBDT(totals.grandTotal)} · {lang === 'bn' ? 'চেকআউট' : 'Checkout'}
          </span>
        </button>
      </div>

      {/* Mobile Cart Sheet */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-neutral-950/40 lg:hidden">
          <div className="max-h-[88vh] overflow-hidden rounded-t-2xl bg-white p-2">
            <div className="mb-2 flex items-center justify-between px-2 pt-1">
              <span className="text-sm font-semibold text-neutral-900">
                {lang === 'bn' ? 'বর্তমান বিল' : 'Current Bill'}
              </span>
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                className="rounded-md px-3 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-100"
              >
                {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
              </button>
            </div>
            <div className="h-[76vh]">{renderCartPanel()}</div>
          </div>
        </div>
      )}

      {/* Clean Receipt Modal */}
      {completedSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-neutral-200 bg-white p-5 shadow-xl">
            <div className="flex items-center gap-2 text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              <h3 className="text-sm font-semibold">
                {lang === 'bn' ? 'বিল অফলাইনে সংরক্ষিত হয়েছে' : 'Bill Saved Offline'}
              </h3>
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              {completedSale.invoice_no} · {formatBDT(completedSale.total_amount)}
            </p>

            <div className="my-4 rounded-lg border border-dashed border-neutral-200 bg-neutral-50 p-3 font-mono text-xs text-neutral-800">
              {(completedSale.items || []).map((it) => (
                <div key={it.id} className="flex justify-between py-0.5">
                  <span className="truncate pr-2">
                    {it.product_name} ({it.quantity} {it.unit})
                  </span>
                  <span className="tabular-nums">{formatBDT(it.total_price)}</span>
                </div>
              ))}
              <div className="my-1.5 border-t border-dashed border-neutral-300" />
              <div className="flex justify-between font-semibold">
                <span>Total</span>
                <span>{formatBDT(completedSale.total_amount)}</span>
              </div>
              {completedSale.due_amount > 0 && (
                <div className="flex justify-between text-amber-700">
                  <span>Due</span>
                  <span>{formatBDT(completedSale.due_amount)}</span>
                </div>
              )}
              {completedSale.change_amount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Change</span>
                  <span>{formatBDT(completedSale.change_amount)}</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void printThermalReceipt(completedSale, shop).then((r) => showNotice(r.message))}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-neutral-950 text-xs font-medium text-white hover:bg-neutral-800"
              >
                <Printer className="h-3.5 w-3.5" />
                Print {shop.thermal_width}
              </button>
              <button
                type="button"
                onClick={() => exportSalePdfInvoice(completedSale, shop)}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-neutral-200 bg-white text-xs font-medium text-neutral-700 hover:bg-neutral-50"
              >
                <FileText className="h-3.5 w-3.5" />
                PDF
              </button>
            </div>
            <button
              type="button"
              onClick={() => setCompletedSale(null)}
              className="mt-2 h-10 w-full rounded-lg bg-emerald-700 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              {lang === 'bn' ? 'পরবর্তী ক্রেতা' : 'Next Customer'}
            </button>
          </div>
        </div>
      )}

      <CameraScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(code) => handleBarcodeMatch(code)}
      />
    </div>
  );
};
