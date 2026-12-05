import React, { useEffect, useState } from 'react';
import { Download, Plus, RotateCcw } from 'lucide-react';
import {
  createExpense,
  getProfitAndLossReport,
  getSaleById,
  listExpenses,
  listProducts,
  listPurchases,
  listReturns,
  listSales,
  processReturn,
} from '../db/posRepository';
import { formatBDT } from '../i18n/translations';
import {
  ExpenseRecord,
  Product,
  PurchaseRecord,
  ReturnRecord,
  SaleRecord,
  StaffUser,
  UnitType,
} from '../types/pos';

// 1. Expenses & Accounting
export const ExpensesModule: React.FC<{ currentUser: StaffUser; onDataChanged: () => void }> = ({
  currentUser,
  onDataChanged,
}) => {
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState('Shop Rent');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState('cash');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => setExpenses(await listExpenses());
  useEffect(() => {
    void load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await createExpense({
        category,
        title,
        amount,
        payment_method: method,
        expense_date: date,
        note,
        actor_id: currentUser.id,
      });
      setOpen(false);
      setTitle('');
      setAmount(0);
      setNote('');
      await load();
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save expense.');
    } finally {
      setBusy(false);
    }
  };

  const totalExp = expenses.reduce((sum, x) => sum + x.amount, 0);

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Expenses & Shop Accounting</h2>
          <p className="text-xs text-slate-500">
            Total Recorded Expenses: <span className="font-mono font-semibold text-slate-900">{formatBDT(totalExp)}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            setOpen(true);
          }}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" />
          Record Expense
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Category</th>
                <th className="px-4 py-2.5">Description</th>
                <th className="px-4 py-2.5">Method</th>
                <th className="px-4 py-2.5 text-right">Amount</th>
                <th className="px-4 py-2.5">Sync</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {expenses.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-500">
                    No expenses recorded yet.
                  </td>
                </tr>
              ) : (
                expenses.map((ex) => (
                  <tr key={ex.id}>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{ex.expense_date}</td>
                    <td className="px-4 py-2.5 text-xs font-medium text-slate-800">{ex.category}</td>
                    <td className="px-4 py-2.5 text-slate-700">{ex.title}</td>
                    <td className="px-4 py-2.5 text-xs uppercase text-slate-600">{ex.payment_method}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums text-red-600">
                      {formatBDT(ex.amount)}
                    </td>
                    <td className="px-4 py-2.5 text-xs capitalize text-slate-600">{ex.sync_status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleSave} className="w-full max-w-md rounded-xl bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Record Expense</h3>
            <label className="block text-xs font-medium text-slate-700">
              Category
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
              >
                <option>Shop Rent</option>
                <option>Electricity & Utilities</option>
                <option>Staff Salary</option>
                <option>Transport & Delivery</option>
                <option>Packaging & Bags</option>
                <option>Miscellaneous</option>
              </select>
            </label>
            <input
              required
              placeholder="Expense title (e.g. Monthly DESCO Bill)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-medium text-slate-700">
                Amount (BDT)
                <input
                  type="number"
                  step="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-700">
                Date
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </label>
            </div>
            <label className="block text-xs font-medium text-slate-700">
              Payment Method
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
              >
                <option value="cash">Cash</option>
                <option value="bkash">bKash</option>
                <option value="bank">Bank</option>
              </select>
            </label>
            <input
              placeholder="Note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpen(false)} className="h-9 rounded-lg border px-3 text-xs">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white disabled:opacity-50">
                Save Expense
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

// 2. Sales & Purchase Returns
export const ReturnsModule: React.FC<{ currentUser: StaffUser; onDataChanged: () => void }> = ({
  currentUser,
  onDataChanged,
}) => {
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const [retType, setRetType] = useState<'sale_return' | 'purchase_return'>('sale_return');
  const [selectedRefId, setSelectedRefId] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [qty, setQty] = useState(1);
  const [unitPrice, setUnitPrice] = useState(0);
  const [reason, setReason] = useState('');
  const [refundMethod, setRefundMethod] = useState('cash');
  const [msg, setMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [r, s, p, prods] = await Promise.all([listReturns(), listSales(50), listPurchases(), listProducts()]);
    setReturns(r);
    setSales(s.filter((x) => x.status === 'completed' || x.status === 'partial_return'));
    setPurchases(p);
    setProducts(prods);
    if (prods.length > 0 && !selectedProductId) {
      setSelectedProductId(prods[0].id);
      setUnitPrice(prods[0].retail_price);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleRefChange = async (refId: string) => {
    setSelectedRefId(refId);
    if (retType === 'sale_return' && refId) {
      const fullSale = await getSaleById(refId);
      const firstItem = fullSale?.items?.[0];
      if (firstItem) {
        setSelectedProductId(firstItem.product_id);
        setQty(firstItem.quantity);
        setUnitPrice(firstItem.unit_price);
      }
    }
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const prod = products.find((p) => p.id === selectedProductId);
    if (!prod || !selectedRefId || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      let partyId: string | null = null;
      if (retType === 'sale_return') {
        const fullSale = await getSaleById(selectedRefId);
        partyId = fullSale?.customer_id || null;
      } else {
        const po = purchases.find((x) => x.id === selectedRefId);
        partyId = po?.supplier_id || null;
      }

      const created = await processReturn({
        return_type: retType,
        reference_id: selectedRefId,
        party_id: partyId,
        refund_method: refundMethod,
        reason: reason || 'Customer/supplier return',
        actor_id: currentUser.id,
        items: [
          {
            product_id: prod.id,
            quantity: qty,
            unit: prod.base_unit as UnitType,
            unit_price: unitPrice,
          },
        ],
      });
      setMsg({ text: `Processed ${created.return_no} and updated immutable stock ledger.` });
      setReason('');
      await load();
      onDataChanged();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Return processing failed.', isError: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {msg && (
        <div
          className={`rounded-lg p-3 text-xs font-medium ${
            msg.isError ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      <form onSubmit={handleReturnSubmit} className="rounded-lg border border-neutral-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">Process Sale or Purchase Return</h2>
          <div className="flex rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setRetType('sale_return');
                setSelectedRefId('');
              }}
              className={`rounded-md px-3 py-1 text-xs font-medium ${
                retType === 'sale_return' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Sales Return
            </button>
            <button
              type="button"
              onClick={() => {
                setRetType('purchase_return');
                setSelectedRefId('');
              }}
              className={`rounded-md px-3 py-1 text-xs font-medium ${
                retType === 'purchase_return' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Purchase Return
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-xs font-medium text-slate-700">
            {retType === 'sale_return' ? 'Invoice Reference' : 'Purchase Order Reference'}
            <select
              required
              value={selectedRefId}
              onChange={(e) => void handleRefChange(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
            >
              <option value="">Select reference...</option>
              {retType === 'sale_return'
                ? sales.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.invoice_no} ({formatBDT(s.total_amount)})
                    </option>
                  ))
                : purchases.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.purchase_no} ({formatBDT(po.total_amount)})
                    </option>
                  ))}
            </select>
          </label>

          <label className="text-xs font-medium text-slate-700">
            Product
            <select
              value={selectedProductId}
              onChange={(e) => {
                setSelectedProductId(e.target.value);
                const found = products.find((p) => p.id === e.target.value);
                if (found) setUnitPrice(retType === 'sale_return' ? found.retail_price : found.cost_price);
              }}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-medium text-slate-700">
            Return Quantity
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
            Unit Price / Refund Rate (BDT)
            <input
              type="number"
              step="0.01"
              required
              value={unitPrice}
              onChange={(e) => setUnitPrice(Number(e.target.value))}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
            />
          </label>

          <label className="text-xs font-medium text-slate-700">
            Settlement
            <select
              value={refundMethod}
              onChange={(e) => setRefundMethod(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
            >
              <option value="cash">Cash Refund</option>
              <option value="due_adjustment">Adjust Customer/Supplier Balance</option>
            </select>
          </label>

          <label className="text-xs font-medium text-slate-700">
            Reason
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Damaged, expired, wrong weight..."
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4" />
            Record Return ({formatBDT(qty * unitPrice)})
          </button>
        </div>
      </form>

      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
        <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">Return History</div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="px-4 py-2.5">Return #</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Reason</th>
                <th className="px-4 py-2.5 text-right">Amount</th>
                <th className="px-4 py-2.5">Sync</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {returns.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                    No returns recorded yet.
                  </td>
                </tr>
              ) : (
                returns.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-mono text-xs font-medium text-slate-900">{r.return_no}</td>
                    <td className="px-4 py-2.5 text-xs uppercase text-slate-600">{r.return_type.replace('_', ' ')}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">{r.reason}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                      {formatBDT(r.total_amount)}
                    </td>
                    <td className="px-4 py-2.5 text-xs capitalize text-slate-600">{r.sync_status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

// 3. Reports & Profit/Loss
export const ReportsModule: React.FC = () => {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(today);
  const [pnl, setPnl] = useState<Awaited<ReturnType<typeof getProfitAndLossReport>> | null>(null);

  useEffect(() => {
    void getProfitAndLossReport(startDate, endDate).then(setPnl);
  }, [startDate, endDate]);

  const exportCsv = () => {
    if (!pnl) return;
    const rows = [
      ['Metric', 'Amount (BDT)'],
      ['Period', `${startDate} to ${endDate}`],
      ['Invoices Count', String(pnl.salesCount)],
      ['Gross Revenue', pnl.grossRevenue.toFixed(2)],
      ['Sales Returns', pnl.salesReturns.toFixed(2)],
      ['Discounts Given', pnl.discountsGiven.toFixed(2)],
      ['Cost of Goods Sold (COGS)', pnl.cogs.toFixed(2)],
      ['Gross Profit', pnl.grossProfit.toFixed(2)],
      ['Operating Expenses', pnl.operatingExpenses.toFixed(2)],
      ['Net Profit', pnl.netProfit.toFixed(2)],
      ['Inventory Valuation (Cost)', pnl.stockValuationCost.toFixed(2)],
      ['Inventory Valuation (Retail)', pnl.stockValuationRetail.toFixed(2)],
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BazarPOS-PnL-${startDate}-to-${endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-medium text-slate-600">
            From
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="ml-2 h-9 rounded-lg border border-slate-300 px-2.5 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-600">
            To
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="ml-2 h-9 rounded-lg border border-slate-300 px-2.5 text-sm"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={exportCsv}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800"
        >
          <Download className="h-4 w-4" />
          Export P&L CSV
        </button>
      </div>

      {pnl && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Profit & Loss Statement (BDT)</h3>
            <div className="divide-y divide-slate-100 text-sm">
              {[
                ['Invoices Completed', String(pnl.salesCount)],
                ['Gross Sales Revenue', formatBDT(pnl.grossRevenue)],
                ['Less: Sales Returns', `-${formatBDT(pnl.salesReturns)}`],
                ['Less: Cost of Goods Sold (COGS)', `-${formatBDT(pnl.cogs)}`],
                ['Gross Profit', formatBDT(pnl.grossProfit)],
                ['Less: Operating Expenses', `-${formatBDT(pnl.operatingExpenses)}`],
              ].map(([label, val]) => (
                <div key={label} className="flex justify-between py-2.5">
                  <span className="text-slate-600">{label}</span>
                  <span className="font-mono font-medium tabular-nums text-slate-900">{val}</span>
                </div>
              ))}
              <div className="flex justify-between pt-3 text-base font-bold">
                <span className="text-slate-900">Net Profit / (Loss)</span>
                <span
                  className={`font-mono tabular-nums ${
                    pnl.netProfit >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {formatBDT(pnl.netProfit)}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Current Stock & Tax Valuation</h3>
            <div className="divide-y divide-slate-100 text-sm">
              <div className="flex justify-between py-2.5">
                <span className="text-slate-600">Inventory Valuation (Cost Value)</span>
                <span className="font-mono font-semibold tabular-nums text-slate-900">
                  {formatBDT(pnl.stockValuationCost)}
                </span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-slate-600">Inventory Valuation (Retail Value)</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-700">
                  {formatBDT(pnl.stockValuationRetail)}
                </span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-slate-600">Projected Retail Margin</span>
                <span className="font-mono font-semibold tabular-nums text-slate-900">
                  {formatBDT(pnl.stockValuationRetail - pnl.stockValuationCost)}
                </span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-slate-600">Discounts Granted</span>
                <span className="font-mono tabular-nums text-slate-700">{formatBDT(pnl.discountsGiven)}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-slate-600">VAT / Tax Collected</span>
                <span className="font-mono tabular-nums text-slate-700">{formatBDT(pnl.taxCollected)}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
