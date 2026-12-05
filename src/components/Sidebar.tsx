import React, { useState } from 'react';
import {
  Boxes,
  ChevronDown,
  Cloud,
  LayoutDashboard,
  LogOut,
  Package,
  Settings,
  ShoppingCart,
  Store,
  Users,
  Wallet,
} from 'lucide-react';
import { t, TranslationKey } from '../i18n/translations';
import { Language, NavSection, ShopSettings, StaffUser, UserRole } from '../types/pos';

interface SubMenuItem {
  id: NavSection;
  labelKey: TranslationKey;
  roles: UserRole[];
}

interface SidebarMenuEntry {
  key: string;
  id?: NavSection;
  labelKey?: TranslationKey;
  customLabel?: { en: string; bn: string };
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
  children?: SubMenuItem[];
}

const MENU_STRUCTURE: SidebarMenuEntry[] = [
  {
    key: 'pos',
    id: 'pos',
    labelKey: 'pos',
    icon: ShoppingCart,
    roles: ['owner', 'manager', 'cashier'],
  },
  {
    key: 'dashboard',
    id: 'dashboard',
    labelKey: 'dashboard',
    icon: LayoutDashboard,
    roles: ['owner', 'manager', 'cashier', 'inventory_clerk'],
  },
  {
    key: 'catalog',
    customLabel: { en: 'Catalog & Stock', bn: 'পণ্য ও স্টক' },
    icon: Package,
    roles: ['owner', 'manager', 'inventory_clerk', 'cashier'],
    children: [
      { id: 'products', labelKey: 'products', roles: ['owner', 'manager', 'inventory_clerk'] },
      { id: 'inventory', labelKey: 'inventory', roles: ['owner', 'manager', 'inventory_clerk'] },
      { id: 'purchases', labelKey: 'purchases', roles: ['owner', 'manager', 'inventory_clerk'] },
      { id: 'barcodes', labelKey: 'barcodes', roles: ['owner', 'manager', 'cashier', 'inventory_clerk'] },
    ],
  },
  {
    key: 'parties',
    customLabel: { en: 'Customers & Returns', bn: 'ক্রেতা ও ফেরত' },
    icon: Users,
    roles: ['owner', 'manager', 'cashier'],
    children: [
      { id: 'customers', labelKey: 'customers', roles: ['owner', 'manager', 'cashier'] },
      { id: 'returns', labelKey: 'returns', roles: ['owner', 'manager', 'cashier'] },
    ],
  },
  {
    key: 'accounting',
    customLabel: { en: 'Accounting', bn: 'হিসাব ও রিপোর্ট' },
    icon: Wallet,
    roles: ['owner', 'manager'],
    children: [
      { id: 'expenses', labelKey: 'expenses', roles: ['owner', 'manager'] },
      { id: 'reports', labelKey: 'reports', roles: ['owner', 'manager'] },
    ],
  },
  {
    key: 'inventory_direct',
    id: 'inventory',
    labelKey: 'inventory',
    icon: Boxes,
    roles: [], // kept in Catalog dropdown; reserved for direct shortcut if needed
  },
  {
    key: 'sync',
    id: 'sync',
    labelKey: 'sync',
    icon: Cloud,
    roles: ['owner', 'manager'],
  },
  {
    key: 'system',
    customLabel: { en: 'Settings', bn: 'সেটিংস' },
    icon: Settings,
    roles: ['owner', 'manager', 'cashier', 'inventory_clerk'],
    children: [
      { id: 'settings', labelKey: 'settings', roles: ['owner', 'manager'] },
      { id: 'users', labelKey: 'users', roles: ['owner', 'manager', 'cashier', 'inventory_clerk'] },
      { id: 'backup', labelKey: 'backup', roles: ['owner'] },
    ],
  },
];

interface SidebarProps {
  shop: ShopSettings;
  lang: Language;
  currentUser: StaffUser;
  activeSection: NavSection;
  collapsed: boolean;
  onSelectSection: (section: NavSection) => void;
  onToggleCollapse: () => void;
  onSwitchUserClick: () => void;
  onSignOut: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  shop,
  lang,
  currentUser,
  activeSection,
  collapsed,
  onSelectSection,
  onToggleCollapse,
  onSwitchUserClick,
  onSignOut,
}) => {
  const [openMenus, setOpenMenus] = useState<Record<string, boolean>>({
    catalog: true,
  });

  const toggleGroup = (key: string) => {
    setOpenMenus((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const visibleEntries = MENU_STRUCTURE.filter((entry) => {
    if (!entry.roles.includes(currentUser.role)) return false;
    if (entry.children) {
      return entry.children.some((c) => c.roles.includes(currentUser.role));
    }
    return true;
  });

  const initials = currentUser.full_name
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

  return (
    <aside
      className={`no-print hidden md:sticky md:top-0 md:flex md:h-screen md:shrink-0 md:flex-col bg-[#11101D] text-white transition-[width] duration-200 ease-out select-none z-40 ${
        collapsed ? 'md:w-[76px]' : 'md:w-[252px]'
      }`}
    >
      {/* Top Brand Lockup */}
      <button
        type="button"
        onClick={onToggleCollapse}
        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className={`flex h-14 shrink-0 items-center gap-3 px-5 text-left transition-colors hover:bg-[#1D1B31]/60 ${
          collapsed ? 'justify-center px-0' : ''
        }`}
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#11101D]">
          <Store className="h-5 w-5" />
        </div>
        {!collapsed && (
          <span className="truncate font-display text-[17px] font-semibold tracking-tight text-white">
            {lang === 'bn' && shop.name_bn ? shop.name_bn : shop.name}
          </span>
        )}
      </button>

      {/* Navigation Links & Dropdowns */}
      <nav
        className={`min-h-0 flex-1 py-2 space-y-0.5 ${
          collapsed ? 'overflow-visible' : 'overflow-y-auto'
        }`}
      >
        {visibleEntries.map((entry) => {
          const Icon = entry.icon;
          const label = entry.labelKey
            ? t(entry.labelKey, lang)
            : entry.customLabel?.[lang] || '';

          const permittedChildren = entry.children
            ? entry.children.filter((c) => c.roles.includes(currentUser.role))
            : [];

          const hasChildren = permittedChildren.length > 0;
          const isChildActive = permittedChildren.some((c) => c.id === activeSection);
          const isDirectActive = entry.id === activeSection;
          const isExpanded = Boolean(openMenus[entry.key]);

          if (!hasChildren && entry.id) {
            return (
              <div key={entry.key} className="group relative">
                <button
                  type="button"
                  onClick={() => onSelectSection(entry.id!)}
                  className={`flex h-11 w-full items-center transition-colors ${
                    collapsed ? 'justify-center px-0' : 'gap-3.5 px-5'
                  } ${
                    isDirectActive
                      ? 'bg-[#1D1B31] text-white'
                      : 'text-slate-300 hover:bg-[#1D1B31]/70 hover:text-white'
                  }`}
                >
                  <Icon className={`h-[18px] w-[18px] shrink-0 ${isDirectActive ? 'text-emerald-400' : 'text-slate-300'}`} />
                  {!collapsed && (
                    <span className="truncate text-[13.5px] font-medium">{label}</span>
                  )}
                </button>

                {/* Collapsed Rail Flyout Label */}
                {collapsed && (
                  <div className="pointer-events-none invisible absolute left-full top-0 z-50 min-w-[175px] rounded-r-lg bg-[#1D1B31] px-4 py-2.5 opacity-0 shadow-xl transition-all duration-150 group-hover:pointer-events-auto group-hover:visible group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => onSelectSection(entry.id!)}
                      className="block w-full text-left text-[13.5px] font-medium text-white hover:text-emerald-400"
                    >
                      {label}
                    </button>
                  </div>
                )}
              </div>
            );
          }

          return (
            <div
              key={entry.key}
              className={`group relative transition-colors ${
                !collapsed && isExpanded ? 'bg-[#1D1B31]' : ''
              }`}
            >
              {/* Parent Row */}
              <button
                type="button"
                onClick={() => {
                  if (collapsed) {
                    if (permittedChildren[0]) onSelectSection(permittedChildren[0].id);
                  } else {
                    toggleGroup(entry.key);
                  }
                }}
                className={`flex h-11 w-full items-center transition-colors ${
                  collapsed ? 'justify-center px-0' : 'justify-between px-5'
                } ${
                  isChildActive || (!collapsed && isExpanded)
                    ? 'text-white'
                    : 'text-slate-300 hover:bg-[#1D1B31]/70 hover:text-white'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <Icon
                    className={`h-[18px] w-[18px] shrink-0 ${
                      isChildActive ? 'text-emerald-400' : 'text-slate-300'
                    }`}
                  />
                  {!collapsed && (
                    <span className="truncate text-[13.5px] font-medium">{label}</span>
                  )}
                </div>

                {!collapsed && (
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${
                      isExpanded ? 'rotate-180 text-white' : ''
                    }`}
                  />
                )}
              </button>

              {/* Expanded Inline Sub-Menu (Matching Screenshot Band) */}
              {!collapsed && isExpanded && (
                <div className="pb-2.5 pt-0.5 space-y-0.5">
                  {permittedChildren.map((sub) => {
                    const subActive = activeSection === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => onSelectSection(sub.id)}
                        className={`block w-full py-1.5 pl-[52px] pr-4 text-left text-[13px] transition-colors ${
                          subActive
                            ? 'font-semibold text-white'
                            : 'font-normal text-slate-400 hover:text-white'
                        }`}
                      >
                        {t(sub.labelKey, lang)}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Collapsed Hover Flyout Panel (Exact match to right-hand collapsed bar in screenshot) */}
              {collapsed && (
                <div className="pointer-events-none invisible absolute left-full top-0 z-50 min-w-[200px] rounded-r-lg bg-[#1D1B31] py-2.5 opacity-0 shadow-2xl transition-all duration-150 group-hover:pointer-events-auto group-hover:visible group-hover:opacity-100">
                  <div className="px-4 pb-1.5 text-[14px] font-semibold text-white">
                    {label}
                  </div>
                  <div className="space-y-0.5">
                    {permittedChildren.map((sub) => {
                      const subActive = activeSection === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => onSelectSection(sub.id)}
                          className={`block w-full px-4 py-1.5 text-left text-[13px] transition-colors ${
                            subActive
                              ? 'font-semibold text-emerald-400'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {t(sub.labelKey, lang)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Bottom Profile Card (#1D1B31 matching screenshot) */}
      <div className="shrink-0 bg-[#1D1B31] px-3.5 py-3">
        {collapsed ? (
          <div className="group relative flex justify-center">
            <button
              type="button"
              onClick={onSwitchUserClick}
              title={`${currentUser.full_name} (${currentUser.role})`}
              className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-slate-700/70 text-xs font-semibold text-white hover:bg-slate-600"
            >
              {initials}
            </button>
            <div className="pointer-events-none invisible absolute bottom-0 left-full z-50 min-w-[180px] rounded-r-lg bg-[#1D1B31] py-2 opacity-0 shadow-2xl transition-all duration-150 group-hover:pointer-events-auto group-hover:visible group-hover:opacity-100">
              <div className="px-4 pb-1 text-xs font-semibold text-white">
                {currentUser.full_name.split('(')[0].trim()}
              </div>
              <button
                type="button"
                onClick={onSwitchUserClick}
                className="block w-full px-4 py-1.5 text-left text-xs text-slate-300 hover:text-white"
              >
                {t('switchOperator', lang)}
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="block w-full px-4 py-1.5 text-left text-xs text-rose-300 hover:text-rose-200"
              >
                {t('signOut', lang)}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={onSwitchUserClick}
              title={t('switchOperator', lang)}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left transition-colors hover:bg-white/5"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-700/80 text-xs font-semibold text-white">
                {initials}
              </div>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold text-white">
                  {currentUser.full_name.split('(')[0].trim()}
                </div>
                <div className="truncate text-[11px] capitalize text-slate-400">
                  {currentUser.role.replace('_', ' ')}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={onSignOut}
              title={t('signOut', lang)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-rose-300"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
