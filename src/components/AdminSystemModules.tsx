import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  DatabaseBackup,
  Download,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Upload,
  UserPlus,
  WifiOff,
} from 'lucide-react';
import {
  createStaffUser,
  exportJsonSnapshot,
  getSyncStats,
  listStaffUsers,
  listSyncConflicts,
  listSyncQueue,
  restoreFromJsonSnapshot,
  toggleUserActive,
  updateShopSettings,
  verifyUserPin,
} from '../db/posRepository';
import { exportShopSqliteBinary, importShopSqliteBinary } from '../db/sqliteEngine';
import { kickCashDrawer, pairUsbSerialPrinter } from '../hardware/thermalPrinter';
import { signInSupabaseCloud } from '../sync/supabaseClient';
import {
  isDeviceOnline,
  isSimulatedOffline,
  resolveConflict,
  retryFailedSyncItems,
  runBidirectionalSync,
  setSimulatedOffline,
} from '../sync/syncEngine';
import { ShopSettings, StaffUser, SyncConflict, SyncQueueItem, UserRole } from '../types/pos';

// 11. Users & Roles
export const UsersRolesModule: React.FC<{
  currentUser: StaffUser;
  onSwitchUser: (u: StaffUser) => void;
}> = ({ currentUser, onSwitchUser }) => {
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<UserRole>('cashier');
  const [pin, setPin] = useState('');
  const [email, setEmail] = useState('');

  const [pinPromptUser, setPinPromptUser] = useState<StaffUser | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = async () => setUsers(await listStaffUsers());
  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await createStaffUser({ full_name: fullName, username, role, pin, email }, currentUser.id);
      setAddOpen(false);
      setFullName('');
      setUsername('');
      setPin('');
      setEmail('');
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create staff user.');
    }
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinPromptUser) return;
    const verified = await verifyUserPin(pinPromptUser.id, pinInput);
    if (!verified) {
      setPinError('Invalid PIN code. Please verify your terminal PIN and try again.');
      return;
    }
    onSwitchUser(verified);
    setPinPromptUser(null);
    setPinInput('');
    setPinError(null);
  };

  return (
    <div className="space-y-6">
      {actionError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {actionError}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Users, Staff PINs & Role Permissions</h2>
          <p className="text-xs text-slate-500">
            Active operator: <span className="font-semibold text-slate-800">{currentUser.full_name}</span> ({currentUser.role})
          </p>
        </div>
        {currentUser.role === 'owner' && (
          <button
            type="button"
            onClick={() => {
              setActionError(null);
              setAddOpen(true);
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <UserPlus className="h-4 w-4" />
            Add Staff Account
          </button>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
              <th className="px-4 py-2.5">Staff Member</th>
              <th className="px-4 py-2.5">Username</th>
              <th className="px-4 py-2.5">Role</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Switch / Toggle</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="px-4 py-2.5 font-medium text-slate-900">{u.full_name}</td>
                <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{u.username}</td>
                <td className="px-4 py-2.5 text-xs font-semibold uppercase text-slate-700">{u.role}</td>
                <td className="px-4 py-2.5 text-xs">{u.is_active === 1 ? 'Active' : 'Disabled'}</td>
                <td className="px-4 py-2.5 text-right">
                  <div className="inline-flex gap-2">
                    {u.id !== currentUser.id && u.is_active === 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPinPromptUser(u);
                          setPinInput('');
                          setPinError(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1 text-xs font-medium text-white"
                      >
                        <KeyRound className="h-3 w-3" />
                        Switch Terminal
                      </button>
                    )}
                    {currentUser.role === 'owner' && u.id !== currentUser.id && (
                      <button
                        type="button"
                        onClick={() =>
                          void toggleUserActive(u.id, u.is_active !== 1, currentUser.id)
                            .then(load)
                            .catch((err) => setActionError(err instanceof Error ? err.message : 'Action failed'))
                        }
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50"
                      >
                        {u.is_active === 1 ? 'Disable' : 'Enable'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Role Matrix */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
          <ShieldCheck className="h-4 w-4 text-emerald-600" />
          Role-Based Access Matrix
        </div>
        <div className="grid grid-cols-1 gap-3 text-xs text-slate-600 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="font-semibold text-slate-900">Owner</div>
            <p className="mt-1">Full access across all 14 modules, user management, P&L, and SQLite backup/restore.</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="font-semibold text-slate-900">Manager</div>
            <p className="mt-1">POS, Products, Purchases, Customers, Expenses, Returns, Reports, and Cloud Sync.</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="font-semibold text-slate-900">Cashier</div>
            <p className="mt-1">POS Billing, Barcodes, Customer Due collections, and Sales Returns.</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="font-semibold text-slate-900">Inventory Clerk</div>
            <p className="mt-1">Products, Categories, Barcodes, Inventory Ledger, and Purchase Receiving.</p>
          </div>
        </div>
      </div>

      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleCreate} className="w-full max-w-sm rounded-xl bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Create Staff Account</h3>
            <input
              required
              placeholder="Full Name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <input
              required
              placeholder="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
            >
              <option value="cashier">Cashier</option>
              <option value="manager">Manager</option>
              <option value="inventory_clerk">Inventory Clerk</option>
              <option value="owner">Owner</option>
            </select>
            <input
              required
              type="password"
              placeholder="4-digit Terminal PIN"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
            />
            <input
              placeholder="Email (optional)"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddOpen(false)} className="h-9 rounded-lg border px-3 text-xs">
                Cancel
              </button>
              <button type="submit" className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white">
                Save User
              </button>
            </div>
          </form>
        </div>
      )}

      {pinPromptUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleVerifyPin} className="w-full max-w-xs rounded-xl bg-white p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Enter PIN · {pinPromptUser.full_name}</h3>
            <input
              type="password"
              autoFocus
              required
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="PIN code"
              className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-center text-lg tracking-widest"
            />
            {pinError && <p className="text-xs text-red-600">{pinError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPinPromptUser(null)} className="h-9 rounded-lg border px-3 text-xs">
                Cancel
              </button>
              <button type="submit" className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white">
                Unlock
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

// 12. Shop Settings
export const ShopSettingsModule: React.FC<{
  shop: ShopSettings;
  currentUser: StaffUser;
  onShopUpdated: (s: ShopSettings) => void;
}> = ({ shop, currentUser, onShopUpdated }) => {
  const [form, setForm] = useState<ShopSettings>(shop);
  const [cloudEmail, setCloudEmail] = useState('');
  const [cloudPassword, setCloudPassword] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setForm(shop), [shop]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const updated = await updateShopSettings(form, currentUser.id);
      onShopUpdated(updated);
      setStatusMsg({ text: 'Shop settings saved locally in SQLite and queued for cloud sync.' });
    } catch (err) {
      setStatusMsg({
        text: err instanceof Error ? err.message : 'Failed to save shop settings.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCloudAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await signInSupabaseCloud(cloudEmail, cloudPassword);
      setStatusMsg({ text: 'Authenticated with Supabase Cloud successfully.' });
    } catch (err) {
      setStatusMsg({
        text: err instanceof Error ? err.message : 'Supabase sign-in failed.',
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {statusMsg && (
        <div
          className={`rounded-lg border p-3 text-xs font-medium ${
            statusMsg.isError
              ? 'border-red-200 bg-red-50 text-red-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Shop Profile, Thermal Hardware & Cloud Config</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-xs font-medium text-slate-700">
            Shop Name (EN)
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Shop Name (বাংলা)
            <input
              value={form.name_bn}
              onChange={(e) => setForm({ ...form, name_bn: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Address
            <input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Phone
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Default VAT / Tax (%)
            <input
              type="number"
              step="0.1"
              value={form.tax_rate}
              onChange={(e) => setForm({ ...form, tax_rate: Number(e.target.value) })}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Thermal Receipt Width
            <select
              value={form.thermal_width}
              onChange={(e) => setForm({ ...form, thermal_width: e.target.value as '58mm' | '80mm' })}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
            >
              <option value="58mm">58mm Thermal Roll</option>
              <option value="80mm">80mm Thermal Roll</option>
            </select>
          </label>
          <label className="text-xs font-medium text-slate-700 sm:col-span-2">
            Receipt Footer Message
            <input
              value={form.receipt_footer}
              onChange={(e) => setForm({ ...form, receipt_footer: e.target.value })}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Supabase Project URL (Optional)
            <input
              value={form.supabase_url}
              onChange={(e) => setForm({ ...form, supabase_url: e.target.value })}
              placeholder="https://xyzcompany.supabase.co"
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Supabase Anon Key (Optional)
            <input
              type="password"
              value={form.supabase_anon_key}
              onChange={(e) => setForm({ ...form, supabase_anon_key: e.target.value })}
              placeholder="eyJhbGci..."
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                void pairUsbSerialPrinter()
                  .then((text) => setStatusMsg({ text }))
                  .catch((e) => setStatusMsg({ text: e instanceof Error ? e.message : 'Printer pairing failed.', isError: true }))
              }
              className="h-9 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Pair USB Printer
            </button>
            <button
              type="button"
              onClick={() =>
                void kickCashDrawer()
                  .then((text) => setStatusMsg({ text }))
                  .catch((e) => setStatusMsg({ text: e instanceof Error ? e.message : 'Drawer test failed.', isError: true }))
              }
              className="h-9 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Test Cash Drawer
            </button>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="h-10 rounded-lg bg-emerald-600 px-5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            Save Settings
          </button>
        </div>
      </form>

      <form onSubmit={handleCloudAuth} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">Supabase Auth Sign-In (Multi-Device Cloud Sync)</h3>
        <p className="text-xs text-slate-500">
          Billing always works offline. Sign in with your Supabase Auth credentials to authorize RLS cloud sync.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="email"
            placeholder="Cloud Account Email"
            value={cloudEmail}
            onChange={(e) => setCloudEmail(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 px-3 text-sm"
          />
          <input
            type="password"
            placeholder="Password"
            value={cloudPassword}
            onChange={(e) => setCloudPassword(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 px-3 text-sm"
          />
          <button
            type="submit"
            className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Authenticate Cloud Session
          </button>
        </div>
      </form>
    </div>
  );
};

// 13. Backup & Restore
export const BackupRestoreModule: React.FC<{ currentUser: StaffUser; onRestored: () => void }> = ({
  currentUser,
  onRestored,
}) => {
  const [msg, setMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const handleDownloadSqlite = async () => {
    try {
      const bytes = await exportShopSqliteBinary(currentUser.shop_id);
      const copy = new Uint8Array(bytes);
      const blob = new Blob([copy], { type: 'application/x-sqlite3' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `BazarPOS-Backup-${new Date().toISOString().slice(0, 10)}.sqlite`;
      a.click();
      URL.revokeObjectURL(url);
      setMsg({ text: 'Exported genuine SQLite binary (.sqlite) backup for your shop.' });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'SQLite export failed.', isError: true });
    }
  };

  const handleDownloadJson = async () => {
    try {
      const json = await exportJsonSnapshot();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `BazarPOS-Snapshot-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setMsg({ text: 'Exported JSON snapshot for your shop.' });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'JSON export failed.', isError: true });
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        const text = await file.text();
        await restoreFromJsonSnapshot(text, currentUser.id);
        setMsg({ text: 'Your shop data was restored cleanly from JSON snapshot.' });
      } else {
        if (currentUser.role !== 'owner' && currentUser.role !== 'manager') {
          throw new Error('Only owner or manager can restore database backups.');
        }
        const buf = await file.arrayBuffer();
        await importShopSqliteBinary(new Uint8Array(buf), currentUser.shop_id);
        setMsg({ text: 'Your shop data was restored cleanly from SQLite binary file.' });
      }
      onRestored();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Restore failed', isError: true });
    } finally {
      inputEl.value = '';
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {msg && (
        <div
          className={`rounded-lg border p-3 text-xs font-medium ${
            msg.isError ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <DatabaseBackup className="h-5 w-5 text-emerald-600" />
            Export Local SQLite Backup
          </div>
          <p className="text-xs text-slate-600">
            Download the complete on-device SQLite database file (compatible with DB Browser for SQLite, Windows EXE,
            and Android APK) or a portable JSON snapshot.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() => void handleDownloadSqlite()}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Download className="h-4 w-4" />
              Export .sqlite File
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadJson()}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Export .json Snapshot
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Upload className="h-5 w-5 text-slate-700" />
            Restore From Backup File
          </div>
          <p className="text-xs text-slate-600">
            Select a previously exported <span className="font-mono">.sqlite</span> or{' '}
            <span className="font-mono">.json</span> backup file to replace the local device database.
          </p>
          <label className="mt-2 inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800">
            <Upload className="h-4 w-4" />
            Choose Backup File
            <input type="file" accept=".sqlite,.db,.json" onChange={handleFileUpload} className="hidden" />
          </label>
        </div>
      </div>
    </div>
  );
};

// 14. Cloud Sync Management
export const CloudSyncModule: React.FC<{ onDataChanged: () => void }> = ({ onDataChanged }) => {
  const [queue, setQueue] = useState<SyncQueueItem[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [stats, setStats] = useState({ pending: 0, syncing: 0, synced: 0, failed: 0, conflicts: 0 });
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [simOffline, setSimOffline] = useState(isSimulatedOffline());

  const load = async () => {
    const [q, c, s] = await Promise.all([listSyncQueue(), listSyncConflicts(), getSyncStats()]);
    setQueue(q);
    setConflicts(c);
    setStats(s);
  };

  useEffect(() => {
    void load();
  }, []);

  const [busy, setBusy] = useState(false);

  const handleSyncNow = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await runBidirectionalSync();
      setSyncMessage(res.message);
      await load();
      onDataChanged();
    } catch (err) {
      setSyncMessage(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRetryFailed = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await retryFailedSyncItems();
      setSyncMessage(res.message);
      await load();
      onDataChanged();
    } catch (err) {
      setSyncMessage(err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleOfflineTest = () => {
    const next = !simOffline;
    setSimulatedOffline(next);
    setSimOffline(next);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div>
          <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Cloud className="h-5 w-5 text-emerald-600" />
            Bidirectional Offline-First Sync Engine
          </div>
          <p className="text-xs text-slate-500">
            Connectivity: {isDeviceOnline() ? 'Online' : 'Offline'} · Batch push with idempotency keys & incremental
            pull checkpoints
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleOfflineTest}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
              simOffline
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-slate-300 bg-white text-slate-700'
            }`}
          >
            <WifiOff className="h-3.5 w-3.5" />
            {simOffline ? 'Offline Simulation ON' : 'Simulate Offline'}
          </button>
          {stats.failed > 0 && (
            <button
              type="button"
              onClick={() => void handleRetryFailed()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-medium text-red-700"
            >
              Retry Failed ({stats.failed})
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleSyncNow()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync Now
          </button>
        </div>
      </div>

      {syncMessage && (
        <div className="rounded-lg border border-slate-200 bg-slate-100 px-4 py-2.5 text-xs font-medium text-slate-800">
          {syncMessage}
        </div>
      )}

      {/* Unified Queue Status Strip */}
      <div className="grid grid-cols-2 divide-y divide-neutral-200 overflow-hidden rounded-lg border border-neutral-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="p-4">
          <div className="text-xs font-medium text-neutral-500">Pending</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-amber-700">{stats.pending}</div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-neutral-500">Syncing</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-sky-700">{stats.syncing}</div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-neutral-500">Synced</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-700">{stats.synced}</div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-neutral-500">Failed</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-red-600">{stats.failed}</div>
        </div>
      </div>

      {/* Sync Conflicts */}
      {conflicts.filter((c) => c.resolution === 'pending').length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
          <h3 className="text-sm font-semibold text-amber-900">Unresolved Sync Conflicts</h3>
          {conflicts
            .filter((c) => c.resolution === 'pending')
            .map((c) => (
              <div key={c.id} className="rounded-lg border border-amber-200 bg-white p-3 space-y-2 text-xs">
                <div className="font-semibold text-slate-900">
                  {c.entity_table} · {c.entity_id} — {c.conflict_reason}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void resolveConflict(c.id, 'kept_local').then(load)}
                    className="rounded bg-slate-900 px-3 py-1.5 font-medium text-white"
                  >
                    Keep Local Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void resolveConflict(c.id, 'accepted_remote').then(load)}
                    className="rounded border border-slate-300 px-3 py-1.5 font-medium text-slate-800"
                  >
                    Accept Cloud Version
                  </button>
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Persistent Sync Queue Inspector */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
          Persistent SQLite Sync Queue
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="px-4 py-2.5">Table · Op</th>
                <th className="px-4 py-2.5">Idempotency Key</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Retries</th>
                <th className="px-4 py-2.5">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {queue.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                    <CheckCircle2 className="mx-auto mb-1 h-5 w-5 text-emerald-600" />
                    Sync queue is clean. Perform any offline sale or catalog change to inspect queued records.
                  </td>
                </tr>
              ) : (
                queue.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-2 text-xs font-medium text-slate-900">
                      {item.entity_table} · {item.operation}
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-500">{item.idempotency_key}</td>
                    <td className="px-4 py-2 text-xs font-semibold capitalize">
                      <span
                        className={
                          item.status === 'synced'
                            ? 'text-emerald-700'
                            : item.status === 'failed'
                              ? 'text-red-600'
                              : item.status === 'syncing'
                                ? 'text-sky-700'
                                : 'text-amber-700'
                        }
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="px-4 py-2 font-mono text-xs tabular-nums text-slate-600">{item.retry_count}</td>
                    <td className="px-4 py-2 font-mono text-xs text-slate-500">
                      {new Date(item.created_at).toLocaleTimeString()}
                    </td>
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
