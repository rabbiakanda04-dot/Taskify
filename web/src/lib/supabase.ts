import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const OVERRIDE_URL_KEY = 'taskify_supabase_url_override';
const OVERRIDE_ANON_KEY = 'taskify_supabase_anon_key_override';
const DEFAULT_SUPABASE_URL = 'https://pouvzbqbqexxebivvfec.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_vqzAerUZ3zxIPraul8T4cA_WMnMx21j';

export interface SupabaseRuntimeConfig {
  url: string;
  anonKey: string;
  source: 'env' | 'override' | 'none';
}

let cachedClient: SupabaseClient | null = null;
let cachedKeySignature = '';

function safeStorageGet(key: string): string {
  try {
    return (window.localStorage.getItem(key) ?? '').trim();
  } catch {
    return '';
  }
}

export function getSupabaseConfig(): SupabaseRuntimeConfig {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

  const overrideUrl = safeStorageGet(OVERRIDE_URL_KEY);
  const overrideKey = safeStorageGet(OVERRIDE_ANON_KEY);

  if (overrideUrl && overrideKey) {
    return { url: overrideUrl, anonKey: overrideKey, source: 'override' };
  }
  if (envUrl && envKey) {
    return { url: envUrl, anonKey: envKey, source: 'env' };
  }
  return {
    url: DEFAULT_SUPABASE_URL,
    anonKey: DEFAULT_SUPABASE_ANON_KEY,
    source: 'env',
  };
}

export function isSupabaseConfigured(): boolean {
  const cfg = getSupabaseConfig();
  return Boolean(cfg.url && cfg.anonKey && cfg.url.startsWith('http'));
}

export function setSupabaseRuntimeOverride(url: string, anonKey: string): void {
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const cleanKey = anonKey.trim();
  try {
    if (cleanUrl && cleanKey) {
      window.localStorage.setItem(OVERRIDE_URL_KEY, cleanUrl);
      window.localStorage.setItem(OVERRIDE_ANON_KEY, cleanKey);
    } else {
      window.localStorage.removeItem(OVERRIDE_URL_KEY);
      window.localStorage.removeItem(OVERRIDE_ANON_KEY);
    }
  } catch {
    // Ignore storage quota / private mode failures
  }
  cachedClient = null;
  cachedKeySignature = '';
}

export function clearSupabaseRuntimeOverride(): void {
  setSupabaseRuntimeOverride('', '');
}

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey || !cfg.url.startsWith('http')) {
    return null;
  }
  const sig = `${cfg.url}|${cfg.anonKey}`;
  if (cachedClient && cachedKeySignature === sig) {
    return cachedClient;
  }
  cachedClient = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'taskify-supabase-auth',
    },
  });
  cachedKeySignature = sig;
  return cachedClient;
}
