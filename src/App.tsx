import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Boxes,
  Cloud,
  DatabaseBackup,
  FileSpreadsheet,
  Globe,
  HandCoins,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  Settings,
  ShoppingCart,
  Truck,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ExpensesModule,
  ReportsModule,
  ReturnsModule,
} from './components/AccountingReturnsModule';
import {
  BackupRestoreModule,
  CloudSyncModule,
  ShopSettingsModule,
  UsersRolesModule,
} from './components/AdminSystemModules';
import { AuthScreen } from './components/AuthScreen';
import { BarcodesModule } from './components/BarcodesModule';
import { CustomersDueModule } from './components/CustomersDueModule';
import { DashboardModule } from './components/DashboardModule';
import { InventoryModule } from './components/InventoryModule';
import { PosBillingModule } from './components/PosBillingModule';
import { ProductsModule } from './components/ProductsModule';
import { PurchasesModule } from './components/PurchasesModule';
import { Sidebar } from './components/Sidebar';
import {
  getActiveShopId,
  getShopSettings,
  getSyncStats,
  hasAnyRegisteredUsers,
  logoutSession,
  updateShopSettings,
} from './db/posRepository';
import { getSQLiteDb } from './db/sqliteEngine';
import { t, TranslationKey } from './i18n/translations';
import {
  isDeviceOnline,
  runBidirectionalSync,
  startAutoSyncLoop,
  subscribeSyncUpdates,
} from './sync/syncEngine';
import { Language, NavSection, ShopSettings, StaffUser, UserRole } from './types/pos';

interface NavItem {
  id: NavSection;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
}

const NAV_ITEMS: NavItem[] = [
  { id: 'pos', labelKey: 'pos', icon: ShoppingCart, roles: ['owner', 'manager', 'cashier'] },
  { id: 'dashboard', labelKey: 'dashboard', icon: LayoutDashboard, roles: ['owner', 'manager', 'cashier', 'inventory_clerk'] },
  { id: 'products', labelKey: 'products', icon: Package, roles: ['owner', 'manager', 'inventory_clerk'] },
  { id: 'inventory', labelKey: 'inventory', icon: Boxes, roles: ['owner', 'manager', 'inventory_clerk'] },
  { id: 'purchases', labelKey: 'purchases', icon: Truck, roles: ['owner', 'manager', 'inventory_clerk'] },
  { id: 'barcodes', labelKey: 'barcodes', icon: ScanBarcode, roles: ['owner', 'manager', 'cashier', 'inventory_clerk'] },
  { id: 'customers', labelKey: 'customers', icon: HandCoins, roles: ['owner', 'manager', 'cashier'] },
  { id: 'returns', labelKey: 'returns', icon: RotateCcw, roles: ['owner', 'manager', 'cashier'] },
  { id: 'expenses', labelKey: 'expenses', icon: FileSpreadsheet, roles: ['owner', 'manager'] },
  { id: 'reports', labelKey: 'reports', icon: BarChart3, roles: ['owner', 'manager'] },
  { id: 'sync', labelKey: 'sync', icon: Cloud, roles: ['owner', 'manager'] },
  { id: 'users', labelKey: 'users', icon: Users, roles: ['owner', 'manager', 'cashier', 'inventory_clerk'] },
  { id: 'backup', labelKey: 'backup', icon: DatabaseBackup, roles: ['owner'] },
  { id: 'settings', labelKey: 'settings', icon: Settings, roles: ['owner', 'manager'] },
];

export default function App() {
  const [ready, setReady] = useState(false);
  const [hasRegisteredUsers, setHasRegisteredUsers] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [shop, setShop] = useState<ShopSettings | null>(null);
  const [currentUser, setCurrentUser] = useState<StaffUser | null>(null);
  const [demoNotice, setDemoNotice] = useState<{ username: string; password: string } | null>(null);
  const [copiedDemo, setCopiedDemo] = useState(false);
  const [activeSection, setActiveSection] = useState<NavSection>('pos');
  const [lang, setLang] = useState<Language>('en');
  const [refreshTick, setRefreshTick] = useState(0);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [online, setOnline] = useState(isDeviceOnline());
  const [syncCounts, setSyncCounts] = useState({ pending: 0, syncing: 0, synced: 0, failed: 0, conflicts: 0 });

  const refreshSyncBanner = useCallback(async () => {
    setOnline(isDeviceOnline());
    if (!getActiveShopId()) return;
    try {
      const stats = await getSyncStats();
      setSyncCounts(stats);
    } catch {
      // ignore pre-auth
    }
  }, []);

  const bootDatabase = useCallback(async () => {
    try {
      await getSQLiteDb();
      const anyUsers = await hasAnyRegisteredUsers();
      setHasRegisteredUsers(anyUsers);
      if (getActiveShopId()) {
        const loadedShop = await getShopSettings();
        setShop(loadedShop);
        setLang(loadedShop.language || 'en');
        await refreshSyncBanner();
      }
      setReady(true);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Failed to initialize local SQLite engine.');
    }
  }, [refreshSyncBanner]);

  useEffect(() => {
    void bootDatabase();
  }, [bootDatabase]);

  useEffect(() => {
    if (!ready || !currentUser || !shop) return;
    const stopLoop = startAutoSyncLoop();
    const unsub = subscribeSyncUpdates(() => {
      void refreshSyncBanner();
    });
    const handleNet = () => void refreshSyncBanner();
    window.addEventListener('online', handleNet);
    window.addEventListener('offline', handleNet);
    return () => {
      stopLoop();
      unsub();
      window.removeEventListener('online', handleNet);
      window.removeEventListener('offline', handleNet);
    };
  }, [ready, currentUser, shop, refreshSyncBanner]);

  const handleDataChanged = useCallback(() => {
    setRefreshTick((n) => n + 1);
    void refreshSyncBanner();
  }, [refreshSyncBanner]);

  const handleAuthenticated = useCallback(
    ({
      user,
      shop: authedShop,
      demoCredentials,
    }: {
      user: StaffUser;
      shop: ShopSettings;
      demoCredentials?: { username: string; password: string };
    }) => {
      setHasRegisteredUsers(true);
      setCurrentUser(user);
      setShop(authedShop);
      setDemoNotice(demoCredentials || null);
      setCopiedDemo(false);
      setLang(authedShop.language || 'en');
      const firstAllowed = NAV_ITEMS.find((n) => n.roles.includes(user.role))?.id || 'dashboard';
      setActiveSection(firstAllowed);
      setRefreshTick((n) => n + 1);
      void refreshSyncBanner();
    },
    [refreshSyncBanner]
  );

  const handleSignOut = useCallback(() => {
    logoutSession();
    setCurrentUser(null);
    setShop(null);
    setDemoNotice(null);
    setActiveSection('pos');
    setMobileMoreOpen(false);
    setSyncCounts({ pending: 0, syncing: 0, synced: 0, failed: 0, conflicts: 0 });
    void hasAnyRegisteredUsers().then(setHasRegisteredUsers).catch(() => {});
  }, []);

  const toggleLanguage = async () => {
    const next: Language = lang === 'en' ? 'bn' : 'en';
    setLang(next);
    if (!shop || !currentUser) return;
    if (currentUser.role === 'owner' || currentUser.role === 'manager') {
      const updated = await updateShopSettings({ language: next }, currentUser.id);
      setShop(updated);
    } else {
      setShop({ ...shop, language: next });
    }
  };

  if (bootError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAFAFA] p-6">
        <div className="max-w-md rounded-lg border border-red-200 bg-white p-6 text-center">
          <h1 className="text-base font-semibold text-red-700">SQLite Initialization Error</h1>
          <p className="mt-2 text-sm text-neutral-600">{bootError}</p>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAFAFA]">
        <div className="space-y-2.5 text-center">
          <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-neutral-900 border-t-transparent" />
          <div className="text-xs font-medium text-neutral-500">Opening shop register...</div>
        </div>
      </div>
    );
  }

  if (!shop || !currentUser) {
    return (
      <AuthScreen
        initialMode={hasRegisteredUsers ? 'login' : 'register'}
        lang={lang}
        onToggleLanguage={() => void toggleLanguage()}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const permittedNav = NAV_ITEMS.filter((item) => item.roles.includes(currentUser.role));
  const permittedSectionIds = new Set(permittedNav.map((n) => n.id));
  const resolvedSection: NavSection = permittedSectionIds.has(activeSection)
    ? activeSection
    : permittedNav[0]?.id || 'dashboard';
  const currentNavItem = permittedNav.find((n) => n.id === resolvedSection) || permittedNav[0];

  const syncLabel =
    syncCounts.syncing > 0
      ? `${t('syncing', lang)} (${syncCounts.syncing})`
      : syncCounts.failed > 0
        ? `${t('failed', lang)} (${syncCounts.failed})`
        : syncCounts.pending > 0
          ? `${t('pending', lang)} (${syncCounts.pending})`
          : t('synced', lang);

  return (
    <div className="flex min-h-screen flex-col bg-[#FAFAFA] text-neutral-900 md:flex-row">
      {/* Dark-Navy Collapsible Dropdown Sidebar */}
      <Sidebar
        shop={shop}
        lang={lang}
        currentUser={currentUser}
        activeSection={resolvedSection}
        collapsed={sidebarCollapsed}
        onSelectSection={(sec) => {
          if (permittedSectionIds.has(sec)) setActiveSection(sec);
        }}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onSwitchUserClick={() => setActiveSection('users')}
        onSignOut={handleSignOut}
      />

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar with Sidebar Collapse Trigger */}
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-neutral-200/70 bg-white/90 px-4 backdrop-blur-xs md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="hidden md:inline-flex h-8 w-8 items-center justify-center rounded-md text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-950"
              aria-label="Toggle sidebar"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>
            <h1 className="truncate font-display text-[15px] font-semibold text-neutral-950">
              {t(currentNavItem.labelKey, lang)}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void runBidirectionalSync().then(refreshSyncBanner)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-50 whitespace-nowrap"
            >
              {online ? (
                <Wifi className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-amber-600" />
              )}
              <span className="hidden sm:inline">{online ? t('onlineMode', lang) : t('offlineMode', lang)}</span>
              <span className="text-neutral-300" aria-hidden="true">
                ·
              </span>
              <RefreshCw
                className={`h-3 w-3 ${syncCounts.syncing > 0 ? 'animate-spin text-sky-600' : 'text-neutral-400'}`}
              />
              <span>{syncLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => void toggleLanguage()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 whitespace-nowrap"
            >
              <Globe className="h-3.5 w-3.5 text-neutral-400" />
              {lang === 'en' ? 'বাংলা' : 'EN'}
            </button>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 pb-32 md:p-7 md:pb-10">
          {demoNotice && (
            <div className="no-print mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950">
              <div className="space-y-0.5">
                <div className="font-semibold">
                  {lang === 'bn'
                    ? 'ডেমো শপ তৈরি হয়েছে! পরবর্তীতে লগইনের জন্য তথ্য সংরক্ষণ করুন:'
                    : 'Demo Shop created! Save these credentials to sign back in later:'}
                </div>
                <div className="font-mono text-[11px] text-emerald-900">
                  Username: <span className="font-semibold">{demoNotice.username}</span> · Password:{' '}
                  <span className="font-semibold">{demoNotice.password}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(
                      `Username: ${demoNotice.username}\nPassword: ${demoNotice.password}`
                    );
                    setCopiedDemo(true);
                  }}
                  className="h-7 rounded-md border border-emerald-300 bg-white px-2.5 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                >
                  {copiedDemo ? (lang === 'bn' ? 'কপি হয়েছে' : 'Copied') : lang === 'bn' ? 'কপি করুন' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={() => setDemoNotice(null)}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-emerald-800 hover:bg-emerald-200/70"
                  aria-label="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
          {resolvedSection === 'dashboard' && (
            <DashboardModule
              lang={lang}
              shop={shop}
              onNavigate={(sec) => {
                if (permittedSectionIds.has(sec)) setActiveSection(sec);
              }}
              refreshTick={refreshTick}
            />
          )}
          {resolvedSection === 'pos' && (
            <PosBillingModule
              lang={lang}
              shop={shop}
              currentUser={currentUser}
              onDataChanged={handleDataChanged}
            />
          )}
          {resolvedSection === 'products' && (
            <ProductsModule lang={lang} currentUser={currentUser} onDataChanged={handleDataChanged} />
          )}
          {resolvedSection === 'barcodes' && <BarcodesModule />}
          {resolvedSection === 'inventory' && (
            <InventoryModule lang={lang} currentUser={currentUser} onDataChanged={handleDataChanged} />
          )}
          {resolvedSection === 'purchases' && (
            <PurchasesModule currentUser={currentUser} onDataChanged={handleDataChanged} />
          )}
          {resolvedSection === 'customers' && (
            <CustomersDueModule currentUser={currentUser} onDataChanged={handleDataChanged} />
          )}
          {resolvedSection === 'expenses' && (
            <ExpensesModule currentUser={currentUser} onDataChanged={handleDataChanged} />
          )}
          {resolvedSection === 'returns' && (
            <ReturnsModule currentUser={currentUser} onDataChanged={handleDataChanged} />
          )}
          {resolvedSection === 'reports' && <ReportsModule />}
          {resolvedSection === 'users' && (
            <UsersRolesModule
              currentUser={currentUser}
              onSwitchUser={(u) => {
                const nextPermitted = NAV_ITEMS.filter((item) => item.roles.includes(u.role));
                setCurrentUser(u);
                setActiveSection(nextPermitted[0]?.id || 'dashboard');
              }}
            />
          )}
          {resolvedSection === 'settings' && (
            <ShopSettingsModule currentUser={currentUser} shop={shop} onShopUpdated={(s) => setShop(s)} />
          )}
          {resolvedSection === 'backup' && (
            <BackupRestoreModule
              currentUser={currentUser}
              onRestored={() => {
                void bootDatabase();
                handleDataChanged();
              }}
            />
          )}
          {resolvedSection === 'sync' && <CloudSyncModule onDataChanged={handleDataChanged} />}
        </main>
      </div>

      {/* Mobile Fixed Bottom Bar */}
      <nav className="no-print fixed bottom-0 left-0 right-0 z-40 grid h-14 grid-cols-4 border-t border-neutral-200 bg-white/95 backdrop-blur-xs md:hidden">
        {(
          [
            ['pos', ShoppingCart, t('pos', lang)],
            ['inventory', Boxes, t('inventory', lang)],
            ['customers', HandCoins, t('customers', lang)],
          ] as const
        ).map(([id, Icon, label]) => {
          const active = activeSection === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setActiveSection(id);
                setMobileMoreOpen(false);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                active ? 'text-neutral-950' : 'text-neutral-400'
              }`}
            >
              <Icon className={`h-5 w-5 ${active ? 'text-emerald-700' : ''}`} />
              <span className="max-w-[76px] truncate">{label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMoreOpen(true)}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
            mobileMoreOpen ? 'text-neutral-950' : 'text-neutral-400'
          }`}
        >
          <Menu className="h-5 w-5" />
          <span>{t('more', lang)}</span>
        </button>
      </nav>

      {/* Mobile Dark-Navy Drawer matching Sidebar */}
      {mobileMoreOpen && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-neutral-950/50 md:hidden">
          <div className="max-h-[82vh] overflow-y-auto rounded-t-2xl bg-[#11101D] p-4 text-white">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0 truncate text-sm font-semibold text-white">
                {shop.name} · {currentUser.full_name.split('(')[0].trim()}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex h-8 items-center gap-1 rounded-md bg-rose-500/20 px-2.5 text-xs font-medium text-rose-200 hover:bg-rose-500/30"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  {t('signOut', lang)}
                </button>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 hover:bg-[#1D1B31]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {permittedNav.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveSection(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className={`flex h-11 items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium ${
                      active
                        ? 'bg-[#1D1B31] text-emerald-400'
                        : 'bg-[#1D1B31]/50 text-slate-200 hover:bg-[#1D1B31]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{t(item.labelKey, lang)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
