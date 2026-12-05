import React, { useEffect, useState } from 'react';
import { HandCoins, UserPlus } from 'lucide-react';
import {
  listCustomerPayments,
  listCustomers,
  recordCustomerPayment,
  saveCustomer,
} from '../db/posRepository';
import { formatBDT } from '../i18n/translations';
import { Customer, CustomerPayment, StaffUser } from '../types/pos';

interface CustomersDueModuleProps {
  currentUser: StaffUser;
  onDataChanged: () => void;
}

export const CustomersDueModule: React.FC<CustomersDueModuleProps> = ({ currentUser, onDataChanged }) => {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [payments, setPayments] = useState<CustomerPayment[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<Customer | null>(null);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [creditLimit, setCreditLimit] = useState(10000);
  const [openingDue, setOpeningDue] = useState(0);

  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState('cash');
  const [payNote, setPayNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    const [c, p] = await Promise.all([listCustomers(), listCustomerPayments()]);
    setCustomers(c);
    setPayments(p);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await saveCustomer({
        name,
        phone,
        address,
        credit_limit: creditLimit,
        opening_due: openingDue,
      });
      setAddOpen(false);
      setName('');
      setPhone('');
      setAddress('');
      setOpeningDue(0);
      await load();
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setBusy(false);
    }
  };

  const handleCollectDue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget || payAmount <= 0 || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await recordCustomerPayment({
        customer_id: payTarget.id,
        amount: payAmount,
        payment_method: payMethod,
        note: payNote,
        actor_id: currentUser.id,
      });
      setPayTarget(null);
      setPayAmount(0);
      setPayNote('');
      await load();
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment recording failed.');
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
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Customers & Baki (Due) Ledger</h2>
          <p className="text-xs text-slate-500">Track customer credit limits, balances, and due collections.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            setAddOpen(true);
          }}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
        >
          <UserPlus className="h-4 w-4" />
          Add Customer
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Phone · Address</th>
                <th className="px-4 py-2.5 text-right">Credit Limit</th>
                <th className="px-4 py-2.5 text-right">Current Due</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                    No customers recorded yet.
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-medium text-slate-900">{c.name}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      {c.phone} {c.address ? `· ${c.address}` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600">
                      {formatBDT(c.credit_limit)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono text-sm font-semibold tabular-nums ${
                        c.current_due > 0 ? 'text-amber-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatBDT(c.current_due)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {c.current_due > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg(null);
                            setPayTarget(c);
                            setPayAmount(c.current_due);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                        >
                          <HandCoins className="h-3.5 w-3.5" />
                          Collect Due
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payment Ledger */}
      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
        <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
          Due Collection History
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Method</th>
                <th className="px-4 py-2.5 text-right">Amount Paid</th>
                <th className="px-4 py-2.5">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                    No customer due collections recorded yet.
                  </td>
                </tr>
              ) : (
                payments.map((pm) => (
                  <tr key={pm.id}>
                    <td className="px-4 py-2 font-mono text-xs text-slate-500">
                      {new Date(pm.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-2 font-medium text-slate-900">{pm.customer_name}</td>
                    <td className="px-4 py-2 text-xs uppercase text-slate-600">{pm.payment_method}</td>
                    <td className="px-4 py-2 text-right font-mono text-xs font-semibold tabular-nums text-emerald-700">
                      {formatBDT(pm.amount)}
                    </td>
                    <td className="px-4 py-2 text-xs text-slate-600">{pm.note || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleSaveCustomer} className="w-full max-w-md rounded-xl bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Add Customer</h3>
            <input
              required
              placeholder="Full Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <input
              required
              placeholder="Phone Number"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <input
              placeholder="Address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-medium text-slate-700">
                Credit Limit (BDT)
                <input
                  type="number"
                  value={creditLimit}
                  onChange={(e) => setCreditLimit(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-700">
                Opening Due (BDT)
                <input
                  type="number"
                  value={openingDue}
                  onChange={(e) => setOpeningDue(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddOpen(false)} className="h-9 rounded-lg border px-3 text-xs">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                Save Customer
              </button>
            </div>
          </form>
        </div>
      )}

      {payTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleCollectDue} className="w-full max-w-sm rounded-xl bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Collect Due · {payTarget.name}</h3>
            <p className="text-xs text-slate-500">Outstanding Due: {formatBDT(payTarget.current_due)}</p>
            <label className="block text-xs font-medium text-slate-700">
              Payment Amount (BDT)
              <input
                type="number"
                step="0.01"
                required
                value={payAmount}
                onChange={(e) => setPayAmount(Number(e.target.value))}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Method
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
              >
                <option value="cash">Cash</option>
                <option value="bkash">bKash</option>
                <option value="nagad">Nagad</option>
                <option value="bank">Bank Transfer</option>
              </select>
            </label>
            <input
              placeholder="Note (optional)"
              value={payNote}
              onChange={(e) => setPayNote(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPayTarget(null)} className="h-9 rounded-lg border px-3 text-xs">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                Record Payment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
