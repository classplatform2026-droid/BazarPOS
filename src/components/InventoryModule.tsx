import React, { useEffect, useState } from 'react';
import { ArrowDownUp, Layers } from 'lucide-react';
import { listBatches, listProducts, listStockLedger, recordStockAdjustment } from '../db/posRepository';
import { formatUnitLabel } from '../i18n/translations';
import { Language, Product, ProductBatch, StaffUser, StockLedgerEntry } from '../types/pos';

interface InventoryModuleProps {
  lang: Language;
  currentUser: StaffUser;
  onDataChanged: () => void;
}

export const InventoryModule: React.FC<InventoryModuleProps> = ({ lang, currentUser, onDataChanged }) => {
  const [tab, setTab] = useState<'stock' | 'batches' | 'ledger'>('stock');
  const [products, setProducts] = useState<Product[]>([]);
  const [batches, setBatches] = useState<ProductBatch[]>([]);
  const [ledger, setLedger] = useState<StockLedgerEntry[]>([]);

  const [adjustProduct, setAdjustProduct] = useState<Product | null>(null);
  const [qtyDelta, setQtyDelta] = useState<number>(0);
  const [note, setNote] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    const [p, b, l] = await Promise.all([listProducts(), listBatches(), listStockLedger(150)]);
    setProducts(p);
    setBatches(b);
    setLedger(l);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustProduct || qtyDelta === 0 || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await recordStockAdjustment({
        product_id: adjustProduct.id,
        qty_delta: qtyDelta,
        unit: adjustProduct.base_unit,
        note: note.trim() || 'Manual physical count adjustment',
        actor_id: currentUser.id,
      });
      setAdjustProduct(null);
      setQtyDelta(0);
      setNote('');
      await load();
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Stock adjustment failed.');
    } finally {
      setBusy(false);
    }
  };

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-0.5 rounded-md bg-neutral-200/70 p-0.5">
          {(
            [
              ['stock', 'Live Stock Balances'],
              ['batches', 'Batches & Expiry'],
              ['ledger', 'Immutable Stock Ledger'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-sm px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === id ? 'bg-white text-neutral-950 shadow-2xs' : 'text-neutral-600 hover:text-neutral-950'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="text-xs text-neutral-400">
          Computed strictly from immutable ledger movements
        </div>
      </div>

      {tab === 'stock' && (
        <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50/70 text-[11px] font-medium text-neutral-500">
                  <th className="px-4 py-2.5">Product</th>
                  <th className="px-4 py-2.5">SKU</th>
                  <th className="px-4 py-2.5 text-right">Current Stock</th>
                  <th className="px-4 py-2.5 text-right">Alert Min</th>
                  <th className="px-4 py-2.5">Earliest Expiry</th>
                  <th className="px-4 py-2.5 text-right">Ledger Adjustment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-500">
                      No products available in stock yet.
                    </td>
                  </tr>
                ) : (
                  products.map((p) => {
                    const low = p.current_stock <= p.low_stock_threshold;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-medium text-slate-900">{p.name}</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{p.sku}</td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono text-sm font-semibold tabular-nums ${
                            low ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {p.current_stock} {formatUnitLabel(p.base_unit, lang)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600">
                          {p.low_stock_threshold}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600">
                          {p.earliest_expiry || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setAdjustProduct(p)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <ArrowDownUp className="h-3.5 w-3.5" />
                            Adjust
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'batches' && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="px-4 py-2.5">Product</th>
                  <th className="px-4 py-2.5">Batch #</th>
                  <th className="px-4 py-2.5">Expiry Date</th>
                  <th className="px-4 py-2.5 text-right">Initial Qty</th>
                  <th className="px-4 py-2.5 text-right">Remaining</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-500">
                      No batches recorded yet. Receive a purchase order or add opening stock.
                    </td>
                  </tr>
                ) : (
                  batches.map((b) => {
                    const expired = b.expiry_date && b.expiry_date < today;
                    const daysLeft = b.expiry_date
                      ? Math.ceil((new Date(b.expiry_date).getTime() - Date.now()) / 86400000)
                      : null;
                    return (
                      <tr key={b.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-medium text-slate-900">{b.product_name}</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{b.batch_number}</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-700">{b.expiry_date || 'No Expiry'}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600">
                          {b.initial_qty}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums text-slate-900">
                          {b.remaining_qty}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-medium">
                          {expired ? (
                            <span className="text-red-600">Expired</span>
                          ) : daysLeft !== null && daysLeft <= 30 ? (
                            <span className="text-amber-700">Expiring in {daysLeft}d</span>
                          ) : (
                            <span className="text-emerald-700">Active (FEFO)</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'ledger' && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">Product</th>
                  <th className="px-4 py-2.5">Movement</th>
                  <th className="px-4 py-2.5 text-right">Base Delta</th>
                  <th className="px-4 py-2.5">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                      No stock movements recorded yet.
                    </td>
                  </tr>
                ) : (
                  ledger.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2 font-mono text-xs text-slate-500">
                        {new Date(entry.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-2 font-medium text-slate-900">{entry.product_name}</td>
                      <td className="px-4 py-2 text-xs font-medium uppercase text-slate-600">
                        {entry.movement_type.replace('_', ' ')}
                      </td>
                      <td
                        className={`px-4 py-2 text-right font-mono text-xs font-semibold tabular-nums ${
                          entry.base_qty_delta >= 0 ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {entry.base_qty_delta > 0 ? `+${entry.base_qty_delta}` : entry.base_qty_delta}
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-600">{entry.note}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {adjustProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleAdjustSubmit} className="w-full max-w-md rounded-xl bg-white p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-emerald-600" />
              <h3 className="text-base font-semibold text-slate-900">
                Stock Ledger Adjustment · {adjustProduct.name}
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Current Stock: {adjustProduct.current_stock} {adjustProduct.base_unit}. Enter positive (+) to add or
              negative (-) for wastage/damage.
            </p>
            <label className="block text-xs font-medium text-slate-700">
              Quantity Delta ({adjustProduct.base_unit})
              <input
                type="number"
                step="0.01"
                required
                value={qtyDelta}
                onChange={(e) => setQtyDelta(Number(e.target.value))}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Reason / Audit Note
              <input
                required
                placeholder="e.g. Damaged packet or physical stocktake count"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAdjustProduct(null)} className="h-9 rounded-lg border px-3 text-xs">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                Append Ledger Entry
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
