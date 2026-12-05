import React, { useState } from 'react';
import { Eye, EyeOff, Globe, Lock, ShieldCheck, Sparkles, Store, UserPlus } from 'lucide-react';
import { createIsolatedDemoShop, loginWithCredentials, registerUserAndShop } from '../db/posRepository';
import { t } from '../i18n/translations';
import { Language, ShopSettings, StaffUser } from '../types/pos';

interface AuthScreenProps {
  initialMode: 'login' | 'register';
  lang: Language;
  onToggleLanguage: () => void;
  onAuthenticated: (result: {
    user: StaffUser;
    shop: ShopSettings;
    demoCredentials?: { username: string; password: string };
  }) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialMode,
  lang,
  onToggleLanguage,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [loginSecret, setLoginSecret] = useState('');

  // Registration fields
  const [shopName, setShopName] = useState('');
  const [shopNameBn, setShopNameBn] = useState('');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const result = await loginWithCredentials(identifier, loginSecret);
      onAuthenticated(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const result = await registerUserAndShop({
        shopName,
        shopNameBn: shopNameBn || shopName,
        fullName,
        username,
        phone,
        email,
        password: regPassword,
        language: lang,
      });
      onAuthenticated(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Shop registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchDemoShop = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const result = await createIsolatedDemoShop(lang);
      onAuthenticated({
        user: result.user,
        shop: result.shop,
        demoCredentials: result.credentials,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create demo shop.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#FAFAFA] px-4 py-6 text-neutral-900">
      <div className="mx-auto flex w-full max-w-md items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#11101D] text-white">
            <Store className="h-5 w-5" />
          </div>
          <div>
            <div className="font-display text-sm font-semibold tracking-tight text-neutral-950">BazarPOS</div>
            <div className="text-[11px] text-neutral-500">
              {lang === 'bn' ? 'প্রতিটি দোকানের জন্য আলাদা হিসাব' : 'Multi-Shop Grocery POS'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleLanguage}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
        >
          <Globe className="h-3.5 w-3.5 text-neutral-400" />
          {lang === 'en' ? 'বাংলা' : 'EN'}
        </button>
      </div>

      <div className="mx-auto my-8 w-full max-w-md rounded-xl border border-neutral-200 bg-white p-6 shadow-xs">
        {/* Segmented Mode Toggle */}
        <div className="mb-5 grid grid-cols-2 rounded-lg bg-neutral-100 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`flex h-9 items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition-colors ${
              mode === 'login' ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-500 hover:text-neutral-800'
            }`}
          >
            <Lock className="h-3.5 w-3.5" />
            {t('signIn', lang)}
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`flex h-9 items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition-colors ${
              mode === 'register' ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-500 hover:text-neutral-800'
            }`}
          >
            <UserPlus className="h-3.5 w-3.5" />
            {t('createShop', lang)}
          </button>
        </div>

        <div className="mb-5">
          <h1 className="font-display text-lg font-semibold text-neutral-950">
            {mode === 'login' ? t('signIn', lang) : t('createShop', lang)}
          </h1>
          <p className="mt-1 text-xs text-neutral-500">
            {mode === 'login' ? t('authSubtitle', lang) : t('registerSubtitle', lang)}
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

        {mode === 'login' ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <label className="block text-xs font-medium text-neutral-700">
              {t('usernameOrEmail', lang)}
              <input
                type="text"
                required
                autoFocus
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="e.g. karim_store"
                className="mt-1.5 h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 outline-none focus:border-neutral-900"
              />
            </label>

            <label className="block text-xs font-medium text-neutral-700">
              {t('passwordPin', lang)}
              <div className="relative mt-1.5">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={loginSecret}
                  onChange={(e) => setLoginSecret(e.target.value)}
                  placeholder="••••••••"
                  className="h-10 w-full rounded-lg border border-neutral-300 bg-white pl-3 pr-10 text-sm text-neutral-900 outline-none focus:border-neutral-900"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-2.5 top-2.5 text-neutral-400 hover:text-neutral-700"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </label>

            <button
              type="submit"
              disabled={busy}
              className="mt-2 h-10 w-full rounded-lg bg-[#11101D] text-xs font-semibold text-white transition-colors hover:bg-[#1D1B31] disabled:opacity-50"
            >
              {busy ? '...' : t('signIn', lang)}
            </button>
          </form>
        ) : (
          <form onSubmit={handleRegister} className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-neutral-700">
                {t('shopNameEn', lang)} *
                <input
                  type="text"
                  required
                  autoFocus
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="Bismillah Grocery"
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-300 px-3 text-sm outline-none focus:border-neutral-900"
                />
              </label>

              <label className="block text-xs font-medium text-neutral-700">
                {t('shopNameBn', lang)}
                <input
                  type="text"
                  value={shopNameBn}
                  onChange={(e) => setShopNameBn(e.target.value)}
                  placeholder="বিসমিল্লাহ গ্রোসারি"
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-300 px-3 text-sm outline-none focus:border-neutral-900"
                />
              </label>
            </div>

            <label className="block text-xs font-medium text-neutral-700">
              {t('fullName', lang)} *
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Md. Abdul Karim"
                className="mt-1 h-9 w-full rounded-lg border border-neutral-300 px-3 text-sm outline-none focus:border-neutral-900"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-neutral-700">
                Username *
                <input
                  type="text"
                  required
                  minLength={3}
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="karim_store"
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-300 px-3 font-mono text-sm outline-none focus:border-neutral-900"
                />
              </label>

              <label className="block text-xs font-medium text-neutral-700">
                {t('phoneOptional', lang)}
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="017XXXXXXXX"
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-300 px-3 text-sm outline-none focus:border-neutral-900"
                />
              </label>
            </div>

            <label className="block text-xs font-medium text-neutral-700">
              {t('emailOptional', lang)}
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@example.com"
                className="mt-1 h-9 w-full rounded-lg border border-neutral-300 px-3 text-sm outline-none focus:border-neutral-900"
              />
            </label>

            <label className="block text-xs font-medium text-neutral-700">
              {t('passwordPin', lang)} * (min 4 chars)
              <div className="relative mt-1">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={4}
                  autoComplete="new-password"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder="••••••"
                  className="h-9 w-full rounded-lg border border-neutral-300 pl-3 pr-10 text-sm outline-none focus:border-neutral-900"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-2.5 top-2 text-neutral-400 hover:text-neutral-700"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </label>

            <button
              type="submit"
              disabled={busy}
              className="mt-2 h-10 w-full rounded-lg bg-emerald-600 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? '...' : t('createShop', lang)}
            </button>
          </form>
        )}

        <div className="mt-5 border-t border-neutral-100 pt-4">
          <p className="mb-2 text-[11px] text-neutral-500">{t('demoShopHint', lang)}</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleLaunchDemoShop()}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100/80 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
            {t('launchDemoShop', lang)}
          </button>
        </div>

        <div className="mt-4 flex items-center gap-2 border-t border-neutral-100 pt-4 text-[11px] text-neutral-500">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>
            {lang === 'bn'
              ? 'প্রতিটি অ্যাকাউন্টের দোকান, পণ্য ও বিক্রি সম্পূর্ণ আলাদা এবং সুরক্ষিত।'
              : 'Each account is locked to its own isolated shop database and inventory.'}
          </span>
        </div>
      </div>

      <div className="text-center text-[11px] text-neutral-400">
        {lang === 'bn' ? 'অফলাইন ও অনলাইন সাপোর্টেড গ্রোসারি POS' : 'Offline-first Grocery POS'}
      </div>
    </div>
  );
};
