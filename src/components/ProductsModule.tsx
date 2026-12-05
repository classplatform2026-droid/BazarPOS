import React, { useEffect, useState } from 'react';
import { FolderPlus, Layers, Plus, RefreshCw, Search } from 'lucide-react';
import {
  addProductVariant,
  listCategories,
  listProducts,
  listProductVariants,
  saveCategory,
  saveProduct,
} from '../db/posRepository';
import { generateEan13Barcode } from '../hardware/barcodeUtils';
import { formatBDT, formatUnitLabel } from '../i18n/translations';
import { Category, Language, Product, ProductVariant, StaffUser, UnitType } from '../types/pos';

interface ProductsModuleProps {
  lang: Language;
  currentUser: StaffUser;
  onDataChanged: () => void;
}

const UNITS: UnitType[] = ['piece', 'kg', 'gram', 'litre', 'packet', 'box'];

export const ProductsModule: React.FC<ProductsModuleProps> = ({ lang, currentUser, onDataChanged }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [search, setSearch] = useState('');
  const [catModal, setCatModal] = useState(false);
  const [prodModal, setProdModal] = useState(false);
  const [variantTarget, setVariantTarget] = useState<Product | null>(null);

  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [nameBn, setNameBn] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [baseUnit, setBaseUnit] = useState<UnitType>('kg');
  const [allowFractional, setAllowFractional] = useState(true);
  const [costPrice, setCostPrice] = useState(0);
  const [retailPrice, setRetailPrice] = useState(0);
  const [wholesalePrice, setWholesalePrice] = useState(0);
  const [wholesaleMinQty, setWholesaleMinQty] = useState(10);
  const [discountPercent, setDiscountPercent] = useState(0);
  const [lowThreshold, setLowThreshold] = useState(10);
  const [openingStock, setOpeningStock] = useState(0);
  const [expiryDate, setExpiryDate] = useState('');

  const [catName, setCatName] = useState('');
  const [catNameBn, setCatNameBn] = useState('');

  const [varName, setVarName] = useState('');
  const [varRetail, setVarRetail] = useState(0);
  const [varWholesale, setVarWholesale] = useState(0);
  const [varCost, setVarCost] = useState(0);
  const [varMult, setVarMult] = useState(1);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    const [p, c, v] = await Promise.all([listProducts(), listCategories(), listProductVariants()]);
    setProducts(p);
    setCategories(c);
    setVariants(v);
    if (!categoryId && c.length > 0) setCategoryId(c[0].id);
  };

  useEffect(() => {
    void load();
  }, []);

  const variantsByProduct = React.useMemo(() => {
    const map = new Map<string, ProductVariant[]>();
    for (const v of variants) {
      const list = map.get(v.product_id) || [];
      list.push(v);
      map.set(v.product_id, list);
    }
    return map;
  }, [variants]);

  const openNewProduct = () => {
    setErrorMsg(null);
    setEditingId(undefined);
    setName('');
    setNameBn('');
    setCategoryId(categories[0]?.id || '');
    setSku(`GR-${Math.floor(1000 + Math.random() * 9000)}`);
    setBarcode(generateEan13Barcode());
    setBaseUnit('kg');
    setAllowFractional(true);
    setCostPrice(0);
    setRetailPrice(0);
    setWholesalePrice(0);
    setWholesaleMinQty(10);
    setDiscountPercent(0);
    setLowThreshold(10);
    setOpeningStock(0);
    setExpiryDate('');
    setProdModal(true);
  };

  const openEditProduct = (p: Product) => {
    setErrorMsg(null);
    setEditingId(p.id);
    setName(p.name);
    setNameBn(p.name_bn);
    setCategoryId(p.category_id);
    setSku(p.sku);
    setBarcode(p.barcode);
    setBaseUnit(p.base_unit);
    setAllowFractional(p.allow_fractional === 1);
    setCostPrice(p.cost_price);
    setRetailPrice(p.retail_price);
    setWholesalePrice(p.wholesale_price);
    setWholesaleMinQty(p.wholesale_min_qty);
    setDiscountPercent(p.discount_percent);
    setLowThreshold(p.low_stock_threshold);
    setOpeningStock(0);
    setProdModal(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const conversions: { from_unit: UnitType; multiplier: number; price_override: number | null }[] = [];
      if (baseUnit === 'kg') {
        conversions.push({ from_unit: 'gram', multiplier: 0.001, price_override: null });
      }
      await saveProduct(
        {
          id: editingId,
          category_id: categoryId,
          name,
          name_bn: nameBn,
          sku,
          barcode,
          base_unit: baseUnit,
          allow_fractional: allowFractional ? 1 : 0,
          cost_price: costPrice,
          retail_price: retailPrice,
          wholesale_price: wholesalePrice,
          wholesale_min_qty: wholesaleMinQty,
          tax_rate: 0,
          discount_percent: discountPercent,
          low_stock_threshold: lowThreshold,
          opening_stock: editingId ? 0 : openingStock,
          expiry_date: expiryDate || undefined,
          conversions,
        },
        currentUser.id
      );
      setProdModal(false);
      await load();
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim() || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await saveCategory({ name: catName.trim(), name_bn: catNameBn.trim(), color_hex: '#059669' });
      setCatName('');
      setCatNameBn('');
      setCatModal(false);
      await load();
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save category.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddVariant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!variantTarget || !varName.trim() || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await addProductVariant({
        product_id: variantTarget.id,
        variant_name: varName.trim(),
        sku: `${variantTarget.sku}-V${Math.floor(10 + Math.random() * 89)}`,
        barcode: generateEan13Barcode(),
        retail_price: varRetail,
        wholesale_price: varWholesale,
        cost_price: varCost,
        unit_multiplier: varMult,
        unit_label: variantTarget.base_unit,
      });
      setVariantTarget(null);
      setVarName('');
      await load();
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add variant.');
    } finally {
      setBusy(false);
    }
  };

  const filtered = React.useMemo(
    () =>
      products.filter(
        (p) =>
          p.name.toLowerCase().includes(search.toLowerCase()) ||
          p.name_bn.toLowerCase().includes(search.toLowerCase()) ||
          p.barcode.includes(search) ||
          p.sku.toLowerCase().includes(search.toLowerCase())
      ),
    [products, search]
  );

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter products by name, SKU, or barcode..."
            className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm focus:border-emerald-600 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setCatModal(true);
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            <FolderPlus className="h-4 w-4" />
            New Category
          </button>
          <button
            type="button"
            onClick={openNewProduct}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-neutral-950 px-3.5 text-xs font-medium text-white hover:bg-neutral-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Product
          </button>
        </div>
      </div>

      {/* Category Strip */}
      <div className="flex flex-wrap gap-1.5 text-xs text-neutral-600">
        {categories.map((c) => (
          <span key={c.id} className="rounded-md border border-neutral-200 bg-white px-2.5 py-1 font-medium">
            {lang === 'bn' && c.name_bn ? c.name_bn : c.name}
          </span>
        ))}
      </div>

      {/* Products Table */}
      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-neutral-200 bg-neutral-50/70 text-[11px] font-medium text-neutral-500">
                <th className="px-4 py-2.5">Product / Bangla</th>
                <th className="px-4 py-2.5">SKU · Barcode</th>
                <th className="px-4 py-2.5">Unit</th>
                <th className="px-4 py-2.5 text-right">Cost</th>
                <th className="px-4 py-2.5 text-right">Retail</th>
                <th className="px-4 py-2.5 text-right">Wholesale</th>
                <th className="px-4 py-2.5 text-right">Stock</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 text-[13px]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-xs text-neutral-400">
                    {lang === 'bn' ? 'কোনো পণ্য পাওয়া যায়নি।' : 'No products match your filter.'}
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const pVars = variantsByProduct.get(p.id) || [];
                  return (
                    <tr key={p.id} className="hover:bg-neutral-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-neutral-900">{p.name}</div>
                        <div className="text-xs text-neutral-400">
                          {p.name_bn || '—'} · {p.category_name}
                          {pVars.length > 0 ? ` · ${pVars.length} variants` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-neutral-500">
                        <div>{p.sku}</div>
                        <div>{p.barcode}</div>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-neutral-600">
                        {formatUnitLabel(p.base_unit, lang)}
                        {p.allow_fractional === 1 ? ' · Fractional' : ''}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-neutral-500">
                        {formatBDT(p.cost_price)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs font-medium tabular-nums text-neutral-950">
                        {formatBDT(p.retail_price)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-emerald-700">
                        {formatBDT(p.wholesale_price)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs font-medium tabular-nums text-neutral-950">
                        {p.current_stock}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditProduct(p)}
                            className="rounded border border-neutral-200 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setErrorMsg(null);
                              setVariantTarget(p);
                              setVarRetail(p.retail_price);
                              setVarWholesale(p.wholesale_price);
                              setVarCost(p.cost_price);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-neutral-200 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
                          >
                            <Layers className="h-3 w-3" />
                            Variant
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Product Modal */}
      {prodModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSaveProduct}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900">
              {editingId ? 'Edit Grocery Product' : 'Add New Grocery Product'}
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium text-slate-700">
                Product Name (EN)
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-700">
                Product Name (বাংলা)
                <input
                  value={nameBn}
                  onChange={(e) => setNameBn(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-700">
                Category
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-medium text-slate-700">
                Base Unit
                <select
                  value={baseUnit}
                  onChange={(e) => setBaseUnit(e.target.value as UnitType)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
                >
                  {UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-medium text-slate-700">
                SKU
                <input
                  required
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <div className="text-xs font-medium text-slate-700">
                Barcode (EAN-13 / CODE128)
                <div className="mt-1 flex gap-1.5">
                  <input
                    required
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    className="h-9 flex-1 rounded-lg border border-slate-300 px-3 font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setBarcode(generateEan13Barcode())}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs hover:bg-slate-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Gen
                  </button>
                </div>
              </div>
              <label className="text-xs font-medium text-slate-700">
                Cost Price (BDT)
                <input
                  type="number"
                  step="0.01"
                  required
                  value={costPrice}
                  onChange={(e) => setCostPrice(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-700">
                Retail Price (BDT)
                <input
                  type="number"
                  step="0.01"
                  required
                  value={retailPrice}
                  onChange={(e) => setRetailPrice(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-700">
                Wholesale Price (BDT)
                <input
                  type="number"
                  step="0.01"
                  required
                  value={wholesalePrice}
                  onChange={(e) => setWholesalePrice(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-700">
                Low Stock Alert Threshold
                <input
                  type="number"
                  step="0.1"
                  value={lowThreshold}
                  onChange={(e) => setLowThreshold(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              {!editingId && (
                <>
                  <label className="text-xs font-medium text-slate-700">
                    Opening Stock ({baseUnit})
                    <input
                      type="number"
                      step="0.01"
                      value={openingStock}
                      onChange={(e) => setOpeningStock(Number(e.target.value))}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                    />
                  </label>
                  <label className="text-xs font-medium text-slate-700">
                    Batch Expiry Date (Optional)
                    <input
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
                    />
                  </label>
                </>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={allowFractional}
                onChange={(e) => setAllowFractional(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600"
              />
              Allow fractional quantities (e.g. 0.25 KG, 1.50 Litre)
            </label>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button
                type="button"
                onClick={() => setProdModal(false)}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 rounded-lg bg-emerald-600 px-5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Save Product
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Category Modal */}
      {catModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleSaveCategory} className="w-full max-w-sm rounded-xl bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">New Category</h3>
            <input
              required
              placeholder="Category Name (EN)"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <input
              placeholder="Category Name (বাংলা)"
              value={catNameBn}
              onChange={(e) => setCatNameBn(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCatModal(false)} className="h-9 rounded-lg border px-3 text-xs">
                Cancel
              </button>
              <button type="submit" className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Variant Modal */}
      {variantTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleAddVariant} className="w-full max-w-md rounded-xl bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Add Variant · {variantTarget.name}</h3>
            <input
              required
              placeholder="Variant Label (e.g. 5kg Family Pack)"
              value={varName}
              onChange={(e) => setVarName(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-600">
                Unit Multiplier
                <input
                  type="number"
                  step="0.01"
                  value={varMult}
                  onChange={(e) => setVarMult(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <label className="text-xs text-slate-600">
                Cost (BDT)
                <input
                  type="number"
                  step="0.01"
                  value={varCost}
                  onChange={(e) => setVarCost(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <label className="text-xs text-slate-600">
                Retail (BDT)
                <input
                  type="number"
                  step="0.01"
                  value={varRetail}
                  onChange={(e) => setVarRetail(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <label className="text-xs text-slate-600">
                Wholesale (BDT)
                <input
                  type="number"
                  step="0.01"
                  value={varWholesale}
                  onChange={(e) => setVarWholesale(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setVariantTarget(null)} className="h-9 rounded-lg border px-3 text-xs">
                Cancel
              </button>
              <button type="submit" className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white">
                Save Variant
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
