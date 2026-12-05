import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getActiveShopId, getShopSettings } from '../db/posRepository';

let cachedClient: SupabaseClient | null = null;
let cachedKeySignature = '';

export async function getSupabaseClient(): Promise<SupabaseClient | null> {
  let shopUrl = '';
  let shopAnonKey = '';
  if (getActiveShopId()) {
    try {
      const shop = await getShopSettings();
      shopUrl = shop.supabase_url || '';
      shopAnonKey = shop.supabase_anon_key || '';
    } catch {
      // Fall back to environment variables when no shop context is active
    }
  }
  const env = (import.meta as { env?: Record<string, string | undefined> }).env || {};
  const url = (shopUrl || env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (shopAnonKey || env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (!url || !anonKey) {
    return null;
  }

  try {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost' && parsedUrl.hostname !== '127.0.0.1') {
      return null;
    }
  } catch {
    return null;
  }

  const sig = `${url}::${anonKey}`;
  if (cachedClient && cachedKeySignature === sig) {
    return cachedClient;
  }

  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
  });
  cachedKeySignature = sig;
  return cachedClient;
}

export async function signInSupabaseCloud(email: string, password: string) {
  const client = await getSupabaseClient();
  if (!client) {
    throw new Error('Configure Supabase URL and Anon Key in Shop Settings first.');
  }
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signOutSupabaseCloud() {
  const client = await getSupabaseClient();
  if (!client) return;
  await client.auth.signOut();
}

export async function getCloudSession() {
  const client = await getSupabaseClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session;
}
