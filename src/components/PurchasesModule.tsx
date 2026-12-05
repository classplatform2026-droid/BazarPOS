import React, { useEffect, useState } from 'react';
import { Plus, Truck } from 'lucide-react';
import {
  createPurchase,
  listProducts,
  listPurchases,
  listSuppliers,
  listUnitConversions,
  saveSupplier,
} from '../db/posRepository';
import { formatBDT } from '../i18n/translations';
import { Product, PurchaseRecord, StaffUser, Supplier, UnitConversion, UnitType } from '../types/pos';

interface PurchasesModuleProps {
  currentUser: StaffUser;
  onDataChanged: () => void;
}

export const PurchasesModule: React.FC<PurchasesModuleProps> = ({ currentUser, onDataChanged }) => {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [conversions, setConversions] = useState<UnitConversion[]>([]);

  const [supModal, setSupModal] = useState(false);
  const [supName, setSupName] = useState('');
  const [supCompany, setSupCompany] = useState('');
  const [supPhone, setSupPhone] = useState('');

  const [poModal, setPoModal] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [productId, setProductId] = useState('');
  const [purchaseUnit, setPurchaseUnit] = useState<UnitType>('kg');
  const [qty, setQty] = useState(10);
  const [unitCost, setUnitCost] = useState(0);
  const [batchNo, setBatchNo] = useState(`BCH-${Date.now().toString().slice(-5)}`);
  const [expiryDate, setExpiryDate] = useState('');
  const [paidAmount, setPaidAmount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    const [s, p, prods, convs] = await Promise.all([
      listSuppliers(),
      listPurchases(),
      listProducts(),
      listUnitConversions(),
    ]);
    setSuppliers(s);
    setPurchases(p);
    setProducts(prods);
    setConversions(convs);
    if (!supplierId && s.length > 0) setSupplierId(s[0].id);
    if (!productId && prods.length > 0) {
      setProductId(prods[0].id);
      setPurchaseUnit(prods[0].base_unit);
      setUnitCost(prods[0].cost_price);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await saveSupplier({ name: supName, company: supCompany, phone: supPhone, address: '' });
      setSupModal(false);
      setSupName('');
      setSupCompany('');
      setSupPhone('');
      await load();
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save supplier.');
    } finally {
      setBusy(false);
    }
  };

  const handleReceivePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const prod = products.find((p) => p.id === productId);
    if (!prod || !supplierId || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const conv = conversions.find((c) => c.product_id === prod.id && c.from_unit === purchaseUnit);
      const unitMult = purchaseUnit === prod.base_unit ? 1 : conv?.multiplier || 1;
      await createPurchase({
        supplier_id: supplierId,
        paid_amount: paidAmount,
        note: 'Stock received into batch & ledger',
        actor_id: currentUser.id,
        items: [
          {
            product_id: prod.id,
            unit: purchaseUnit,
            unit_multiplier: unitMult,
            quantity: qty,
            unit_cost: unitCost,
            batch_number: batchNo,
            expiry_date: expiryDate || null,
          },
        ],
      });
      setPoModal(false);
      setBatchNo(`BCH-${Date.now().toString().slice(-5)}`);
      await load();
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Purchase failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Suppliers & Purchase Receiving</h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setSupModal(true);
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            <Plus className="h-4 w-4" />
            Add Supplier
          </button>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setPoModal(true);
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <Truck className="h-4 w-4" />
            Receive Stock (PO)
          </button>
        </div>
      </div>

      {/* Suppliers Strip */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {suppliers.length === 0 ? (
          <div className="col-span-full rounded-lg border border-neutral-200 bg-white p-6 text-center text-xs text-slate-500">
            No suppliers added yet.
          </div>
        ) : (
          suppliers.map((s) => (
            <div key={s.id} className="rounded-lg border border-neutral-200 bg-white p-4">
              <div className="font-semibold text-slate-900">{s.company || s.name}</div>
              <div className="text-xs text-slate-500">
                {s.name} · {s.phone}
              </div>
              <div className="mt-2 flex items-baseline justify-between border-t border-slate-100 pt-2 text-xs">
                <span className="text-slate-500">Supplier Payable</span>
                <span className="font-mono font-semibold tabular-nums text-amber-700">
                  {formatBDT(s.current_payable)}
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Purchase History */}
      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
        <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
          Purchase Orders
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="px-4 py-2.5">PO #</th>
                <th className="px-4 py-2.5">Supplier</th>
                <th className="px-4 py-2.5 text-right">Total</th>
                <th className="px-4 py-2.5 text-right">Paid</th>
                <th className="px-4 py-2.5 text-right">Due</th>
                <th className="px-4 py-2.5">Sync</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchases.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-500">
                    No purchase orders recorded yet. Click "Receive Stock (PO)" to receive inventory batches.
                  </td>
                </tr>
              ) : (
                purchases.map((po) => (
                  <tr key={po.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono text-xs font-medium text-slate-900">{po.purchase_no}</td>
                    <td className="px-4 py-2.5 text-slate-700">{po.supplier_name}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                      {formatBDT(po.total_amount)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-emerald-700">
                      {formatBDT(po.paid_amount)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-amber-700">
                      {formatBDT(po.due_amount)}
                    </td>
                    <td className="px-4 py-2.5 text-xs capitalize text-slate-600">{po.sync_status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {supModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleAddSupplier} className="w-full max-w-sm rounded-xl bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">New Supplier</h3>
            <input
              required
              placeholder="Contact Name"
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <input
              required
              placeholder="Company Name"
              value={supCompany}
              onChange={(e) => setSupCompany(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <input
              placeholder="Phone"
              value={supPhone}
              onChange={(e) => setSupPhone(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSupModal(false)} className="h-9 rounded-lg border px-3 text-xs">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {poModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleReceivePurchase} className="w-full max-w-md rounded-xl bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Receive Purchase Batch</h3>
            <label className="block text-xs font-medium text-slate-700">
              Supplier
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.company || s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Product
              <select
                value={productId}
                onChange={(e) => {
                  setProductId(e.target.value);
                  const found = products.find((p) => p.id === e.target.value);
                  if (found) {
                    setPurchaseUnit(found.base_unit);
                    setUnitCost(found.cost_price);
                  }
                }}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.base_unit})
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs font-medium text-slate-700">
                Unit
                <select
                  value={purchaseUnit}
                  onChange={(e) => {
                    const nextUnit = e.target.value as UnitType;
                    setPurchaseUnit(nextUnit);
                    const found = products.find((p) => p.id === productId);
                    if (found) {
                      const conv = conversions.find(
                        (c) => c.product_id === found.id && c.from_unit === nextUnit
                      );
                      const mult = nextUnit === found.base_unit ? 1 : conv?.multiplier || 1;
                      setUnitCost(Number((found.cost_price * mult).toFixed(2)));
                    }
                  }}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 text-sm"
                >
                  {(() => {
                    const found = products.find((p) => p.id === productId);
                    if (!found) return null;
                    const unitSet = new Set<UnitType>([
                      found.base_unit,
                      ...conversions.filter((c) => c.product_id === found.id).map((c) => c.from_unit),
                    ]);
                    return Array.from(unitSet).map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ));
                  })()}
                </select>
              </label>
              <label className="text-xs font-medium text-slate-700">
                Quantity
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={qty}
                  onChange={(e) => setQty(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-700">
                Unit Cost (BDT)
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={unitCost}
                  onChange={(e) => setUnitCost(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-medium text-slate-700">
                Batch Number
                <input
                  required
                  value={batchNo}
                  onChange={(e) => setBatchNo(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-700">
                Expiry Date
                <input
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </label>
            </div>
            <label className="block text-xs font-medium text-slate-700">
              Paid Now (BDT) · Total: {formatBDT(qty * unitCost)}
              <input
                type="number"
                step="0.01"
                min="0"
                value={paidAmount}
                onChange={(e) => setPaidAmount(Number(e.target.value))}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPoModal(false)} className="h-9 rounded-lg border px-3 text-xs">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                Receive Into Stock
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
