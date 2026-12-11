/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/// <reference types="vite/client" />

import { createClient } from '@supabase/supabase-js';
import { Product, Order, DashboardStats, ShopeeOrder, MapsReview, ReportMap, HeroStatsConfig } from '../types';
import { INITIAL_PRODUCTS } from '../data/initialProducts';
import { getAuthHeaders, getFreshAuthHeaders, requestWithCurrentSession, requestWithSessionFallback, resolveActiveInputerIdentity, getSlotIndicatorName } from './auth';
import { getShopeeOrderFormattedText } from '../utils/formatHelpers';

export { getShopeeOrderFormattedText };

export function isDummyOrder(o: any): boolean {
  if (!o) return true;
  const dummyIds = ['ord-1001', 'ord-1002', 'ord-1003', 'ord-1004', 'ord-1005', 'ord-1', 'ord-2', 'ord-3', 'dummy-1', 'dummy-2'];
  if (dummyIds.includes(String(o.id))) return true;
  const dummyNames = ['budi santoso', 'siti rahma', 'randi wijaya', 'agus salim', 'dewi lestari', 'john doe', 'jane doe', 'test order', 'dummy'];
  const buyer = String(o.buyer_name || o.customer_name || '').toLowerCase().trim();
  if (dummyNames.some(name => buyer === name || buyer.includes('dummy') || buyer.includes('sample') || buyer.includes('contoh order'))) return true;
  const notes = String(o.notes || '').toLowerCase();
  if (notes.includes('dummy') || notes.includes('contoh order') || notes.includes('sample order')) return true;
  return false;
}

const MOCK_ORDERS_TO_SEED: Order[] = [];

// Check if Supabase keys are configured in environment
const DEFAULT_SUPABASE_URL = 'https://bqzeriisoekksdkceciy.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJxemVyaWlzb2Vra3Nka2NlY2l5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwNzA0MTksImV4cCI6MjEwNTY0NjQxOX0.B697OaqSHOgp5Lrrme9HoZC2TmKLnonhVgW0uPjTWmg';

function decodeBase64String(str: string): string {
  try {
    if (typeof atob === 'function') {
      return atob(str);
    }
  } catch {}
  try {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(str, 'base64').toString('utf-8');
    }
  } catch {}
  return '';
}

export function sanitizeSupabaseUrl(url: string | undefined): string {
  const DEFAULT_SUPABASE_URL = 'https://bqzeriisoekksdkceciy.supabase.co';
  if (!url || typeof url !== 'string') return DEFAULT_SUPABASE_URL;
  const trimmed = url.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return DEFAULT_SUPABASE_URL;
  if (trimmed.includes('deimhhnkpucajdsgoafd')) {
    return DEFAULT_SUPABASE_URL;
  }
  return trimmed;
}

export function sanitizeSupabaseKey(key: string | undefined): string {
  const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJxemVyaWlzb2Vra3Nka2NlY2l5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwNzA0MTksImV4cCI6MjEwNTY0NjQxOX0.B697OaqSHOgp5Lrrme9HoZC2TmKLnonhVgW0uPjTWmg';
  if (!key || typeof key !== 'string') return DEFAULT_SUPABASE_ANON_KEY;
  const trimmed = key.trim();

  // Support modern Supabase Publishable & Secret API keys (sb_publishable_* / sb_secret_*)
  if ((trimmed.startsWith('sb_publishable_') || trimmed.startsWith('sb_secret_')) && trimmed.length > 20 && !/\s/.test(trimmed)) {
    return trimmed;
  }

  const isValidJwtForNewProject = (jwtString: string): boolean => {
    const parts = jwtString.split('.');
    if (parts.length !== 3) return false;
    try {
      const headerStr = decodeBase64String(parts[0]);
      const payloadStr = decodeBase64String(parts[1]);
      if (!headerStr || !payloadStr) return false;
      const header = JSON.parse(headerStr);
      const payload = JSON.parse(payloadStr);
      return Boolean(header.alg && (payload.role === 'anon' || payload.role === 'service_role' || payload.iss === 'supabase' || payload.ref));
    } catch {
      return false;
    }
  };

  // 1. Direct valid JWT check
  if (isValidJwtForNewProject(trimmed)) {
    return trimmed;
  }

  // 2. If multiple JWTs are concatenated or parts exist, search for valid 3-part slice
  const parts = trimmed.split('.');
  for (let i = 0; i <= parts.length - 3; i++) {
    const candidate = parts.slice(i, i + 3).join('.');
    if (isValidJwtForNewProject(candidate)) {
      return candidate;
    }
  }

  // 3. If standard header was stripped during concatenation: header + payload + signature
  const standardHeader = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9';
  for (let i = 0; i < parts.length - 1; i++) {
    try {
      const payloadStr = decodeBase64String(parts[i]);
      if (payloadStr) {
        const payload = JSON.parse(payloadStr);
        if (payload.role === 'anon' || payload.role === 'service_role' || payload.iss === 'supabase' || payload.ref) {
          const candidate = `${standardHeader}.${parts[i]}.${parts[i + 1]}`;
          if (isValidJwtForNewProject(candidate)) {
            return candidate;
          }
        }
      }
    } catch {}
  }

  return DEFAULT_SUPABASE_ANON_KEY;
}

const rawSupabaseUrl = import.meta.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
const rawSupabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  DEFAULT_SUPABASE_ANON_KEY;

export const supabaseUrl = sanitizeSupabaseUrl(rawSupabaseUrl);
export const supabaseAnonKey = sanitizeSupabaseKey(rawSupabaseAnonKey);

const checkValidUrl = (url: string | undefined): boolean => {
  if (!url) return false;
  try {
    return url.startsWith('http://') || url.startsWith('https://');
  } catch {
    return false;
  }
};

const memoryStorage = new Map<string, string>();

export function pruneLocalStorageCache() {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const isCritical = (
        k.startsWith('sb-') ||
        k.includes('auth') ||
        k.includes('token') ||
        k.includes('USER') ||
        k.includes('user') ||
        k.includes('finance') ||
        k === 'gm_lang' ||
        k.startsWith('gm_admin')
      );
      if (!isCritical) {
        keysToRemove.push(k);
      }
    }
    for (const key of keysToRemove) {
      try {
        localStorage.removeItem(key);
      } catch {}
    }
  } catch (e) {
    console.warn('[Storage] Pruning error:', e);
  }
}

// Auto prune on module initialization
try {
  pruneLocalStorageCache();
} catch {}

export function safeLocalStorageSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    pruneLocalStorageCache();
    try {
      localStorage.setItem(key, value);
    } catch {
      try {
        sessionStorage.setItem(key, value);
      } catch {
        memoryStorage.set(key, value);
      }
    }
  }
}

export const safeAuthStorage = {
  getItem: (key: string): string | null => {
    try {
      const val = localStorage.getItem(key);
      if (val !== null) return val;
    } catch {}
    try {
      const val = sessionStorage.getItem(key);
      if (val !== null) return val;
    } catch {}
    return memoryStorage.get(key) ?? null;
  },
  setItem: (key: string, value: string): void => {
    try {
      localStorage.setItem(key, value);
      return;
    } catch (e) {
      console.warn('[SafeStorage] localStorage.setItem exceeded quota, auto-pruning cache...', e);
      pruneLocalStorageCache();
      try {
        localStorage.setItem(key, value);
        return;
      } catch (retryErr) {
        console.warn('[SafeStorage] localStorage still full after prune. Storing in sessionStorage/memory.', retryErr);
        try {
          sessionStorage.setItem(key, value);
        } catch {
          memoryStorage.set(key, value);
        }
      }
    }
  },
  removeItem: (key: string): void => {
    try { localStorage.removeItem(key); } catch {}
    try { sessionStorage.removeItem(key); } catch {}
    memoryStorage.delete(key);
  }
};

export const isSupabaseConfigured = checkValidUrl(supabaseUrl) && Boolean(supabaseAnonKey);
export const supabase: any = isSupabaseConfigured ? createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: safeAuthStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  }
}) : null;

// Dedicated Supabase Client for Catalog Products & Product Image Storage (reonysrsoaepzykwwfzw)
export const CATALOG_SUPABASE_URL = import.meta.env.VITE_CATALOG_SUPABASE_URL || 'https://reonysrsoaepzykwwfzw.supabase.co';
export const CATALOG_SUPABASE_ANON_KEY = import.meta.env.VITE_CATALOG_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJlb255c3Jzb2FlcHp5a3d3Znp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIzNzMyODIsImV4cCI6MjA5Nzk0OTI4Mn0.QABSWa2rmMrfLAgM88H2ELC4qZIEd33x76cZF8MgBVM';
export const CATALOG_BUCKET_NAME = 'katalog-image';
export const CATALOG_MANIFEST_FILE = 'catalog-products.json';

export const catalogSupabase: any = createClient(CATALOG_SUPABASE_URL, CATALOG_SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  }
});

// Debug log for runtime inspection (safe, only ref and key prefix/suffix are logged)
try {
  const parts = supabaseAnonKey.split('.');
  let keyRef = 'unknown';
  if (parts.length >= 2) {
    const pStr = decodeBase64String(parts[1]);
    if (pStr) keyRef = JSON.parse(pStr).ref || 'unknown';
  }
  console.log('[Supabase Client] Runtime Connected:', {
    url: supabaseUrl,
    projectRef: keyRef,
    keyPrefix: supabaseAnonKey.substring(0, 15) + '...',
    keySuffix: '...' + supabaseAnonKey.substring(supabaseAnonKey.length - 8),
    keyLength: supabaseAnonKey.length,
    isConfigured: isSupabaseConfigured
  });
} catch (e) {
  console.warn('[Supabase Client] Logger failed:', e);
}
let supabaseFailed = false;

export function isSupabaseQuotaError(err: any): boolean {
  if (!err) return false;
  if (err.status === 402 || err.statusCode === 402 || err.code === '402') return true;
  const str = typeof err === 'string' 
    ? err 
    : `${err.message || ''} ${err.details || ''} ${err.hint || ''} ${err.code || ''} ${err.status || ''} ${err.statusText || ''} ${JSON.stringify(err)}`;
  return (
    str.includes('exceed_egress_quota') ||
    str.includes('spend caps') ||
    str.includes('upgrade their plan') ||
    str.includes('Payment Required') ||
    str.includes('402')
  );
}

export function dbIsSupabaseConnected(): boolean {
  return isSupabaseConfigured && !supabaseFailed;
}

// In-memory cache for fetchAllSupabaseRows to reduce Egress
const supabaseQueryCache = new Map<string, { timestamp: number; data: any[] }>();
const CACHE_TTL_MS = 180000; // 180 seconds (3 minutes) cache TTL for efficient egress management

// Client-side Egress Tracker for Vercel/Static hosting environments
export const clientEgressTracker = {
  getToday(): string {
    return new Date().toISOString().split('T')[0];
  },
  getStored() {
    try {
      const raw = localStorage.getItem('gm_client_egress_tracker');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed.date === this.getToday()) return parsed;
    } catch {}
    return null;
  },
  record(table: string, bytes: number) {
    const today = this.getToday();
    const current = this.getStored() || {
      date: today,
      totalBytes: 0,
      queriesCount: 0,
      cacheHitsCount: 0,
      tables: {} as Record<string, { bytes: number; queries: number; cacheHits: number }>
    };
    current.totalBytes += bytes;
    current.queriesCount++;
    if (!current.tables[table]) {
      current.tables[table] = { bytes: 0, queries: 0, cacheHits: 0 };
    }
    current.tables[table].bytes += bytes;
    current.tables[table].queries++;
    try {
      localStorage.setItem('gm_client_egress_tracker', JSON.stringify(current));
    } catch {}
  },
  recordHit(table: string) {
    const today = this.getToday();
    const current = this.getStored() || {
      date: today,
      totalBytes: 0,
      queriesCount: 0,
      cacheHitsCount: 0,
      tables: {} as Record<string, { bytes: number; queries: number; cacheHits: number }>
    };
    current.cacheHitsCount++;
    if (!current.tables[table]) {
      current.tables[table] = { bytes: 0, queries: 0, cacheHits: 0 };
    }
    current.tables[table].cacheHits++;
    try {
      localStorage.setItem('gm_client_egress_tracker', JSON.stringify(current));
    } catch {}
  },
  getSummary() {
    const current = this.getStored() || {
      date: this.getToday(),
      totalBytes: 0,
      queriesCount: 0,
      cacheHitsCount: 0,
      tables: {}
    };
    const targetDailyMB = 150;
    const targetDailyBytes = targetDailyMB * 1024 * 1024;
    const usedMB = current.totalBytes / (1024 * 1024);
    const percentUsed = Math.min(100, Number(((current.totalBytes / targetDailyBytes) * 100).toFixed(2)));
    const totalRequests = current.queriesCount + current.cacheHitsCount;
    const cacheHitRate = totalRequests > 0 ? ((current.cacheHitsCount / totalRequests) * 100).toFixed(1) + '%' : '100%';

    let status = 'OPTIMAL (Sangat Aman)';
    if (percentUsed > 85) status = 'CRITICAL (Mendekati Batas 150MB)';
    else if (percentUsed > 60) status = 'WARNING (Waspada)';

    return {
      today: current.date,
      target_daily_mb: targetDailyMB,
      used_mb: Number(usedMB.toFixed(3)),
      remaining_mb: Number(Math.max(0, targetDailyMB - usedMB).toFixed(3)),
      percent_used: percentUsed,
      status,
      queries_today: current.queriesCount,
      cache_hits_today: current.cacheHitsCount,
      cache_hit_rate: cacheHitRate,
      breakdown: current.tables
    };
  }
};

export function clearSupabaseCache(table?: string) {
  if (table) {
    const cleanTbl = table.replace(/-/g, '_');
    for (const key of supabaseQueryCache.keys()) {
      if (key.startsWith(table + ':') || key.startsWith(cleanTbl + ':')) {
        supabaseQueryCache.delete(key);
      }
    }
  } else {
    supabaseQueryCache.clear();
  }
}

/**
 * Merges newly fetched incremental rows with existing cached rows by unique ID.
 */
function mergeIncrementalRows<T extends { id?: string; created_at?: string }>(existingRows: T[], newRows: T[]): T[] {
  if (!newRows || newRows.length === 0) return existingRows;
  const map = new Map<string, T>();
  // 1. Put all existing rows into map
  for (const item of existingRows) {
    if (item && item.id) {
      map.set(item.id, item);
    }
  }
  // 2. Overwrite / insert new rows
  for (const item of newRows) {
    if (item && item.id) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

/**
 * Helper to fetch rows from Supabase with smart incremental synchronization,
 * memory caching, column selection, and fallback pagination.
 */
export async function fetchAllSupabaseRows<T = any>(
  client: any,
  table: string,
  orderBy: string = 'created_at',
  ascending: boolean = false,
  forceRefresh: boolean = false,
  limit: number = 50000,
  selectColumns: string = '*'
): Promise<T[]> {
  if (!client || supabaseFailed) return [];

  const maxRows = Math.max(1, Math.min(limit, 50000));
  const cacheKey = `${table}:${orderBy}:${ascending}:${maxRows}:${selectColumns}`;
  const cached = supabaseQueryCache.get(cacheKey);
  const now = Date.now();

  // 1. If cache is still valid within CACHE_TTL_MS and no forceRefresh, return immediately with 0 egress
  if (!forceRefresh && cached && (now - cached.timestamp < CACHE_TTL_MS)) {
    clientEgressTracker.recordHit(table);
    return cached.data as T[];
  }

  // 2. Smart Incremental Delta Sync: If we already have existing cached data,
  // query only rows updated since our last sync timestamp (.gte('updated_at' / 'created_at', lastIso))
  if (!forceRefresh && cached && cached.data.length > 0) {
    try {
      const lastIso = new Date(cached.timestamp - 30000).toISOString(); // 30s grace window
      const timeCol = (table === 'maps_orders' || table === 'report_maps') ? 'updated_at' : 'created_at';
      let deltaQuery = client.from(table).select(selectColumns).gte(timeCol, lastIso);
      if (orderBy) {
        deltaQuery = deltaQuery.order(timeCol, { ascending: false });
      }
      const { data: deltaRows, error: deltaErr } = await deltaQuery.limit(200);

      if (!deltaErr && Array.isArray(deltaRows)) {
        const estBytes = deltaRows.length === 0 ? 2 : JSON.stringify(deltaRows).length;
        clientEgressTracker.record(table, estBytes);
        if (deltaRows.length === 0) {
          // No records changed! Update timestamp and return cached data with 0 data transfer
          supabaseQueryCache.set(cacheKey, { timestamp: Date.now(), data: cached.data });
          return cached.data as T[];
        }
        const merged = mergeIncrementalRows(cached.data as any[], deltaRows as any[]);
        supabaseQueryCache.set(cacheKey, { timestamp: Date.now(), data: merged as any });
        return merged as T[];
      }
    } catch (deltaErr) {
      console.warn(`Incremental sync fallback for ${table}:`, deltaErr);
    }
  }

  // 3. Full Snapshot Query (only on initial cold start or explicit manual forceRefresh)
  let allRows: T[] = [];
  let page = 0;
  const pageSize = Math.min(1000, maxRows); // 1000 rows per request
  let hasMore = true;

  while (hasMore && allRows.length < maxRows) {
    const from = page * pageSize;
    const fetchSize = Math.min(pageSize, maxRows - allRows.length);
    const to = from + fetchSize - 1;
    let query = client.from(table).select(selectColumns);
    if (orderBy) {
      query = query.order(orderBy, { ascending });
    }
    const { data, error } = await query.range(from, to);

    if (error) {
      if (isSupabaseQuotaError(error)) {
        if (!supabaseFailed) {
          console.warn('📦 Supabase egress quota notice. Seamlessly falling back to local database.');
        }
        supabaseFailed = true;
      }
      return cached ? (cached.data as T[]) : [];
    }

    if (data && data.length > 0) {
      clientEgressTracker.record(table, JSON.stringify(data).length);
      allRows = allRows.concat(data as T[]);
      if (data.length < fetchSize || allRows.length >= maxRows) {
        hasMore = false;
      } else {
        page++;
      }
    } else {
      hasMore = false;
    }
  }

  supabaseQueryCache.set(cacheKey, { timestamp: Date.now(), data: allRows });
  return allRows;
}

export function getClientDeletedOrders(): string[] {
  try {
    const data = localStorage.getItem('gmsolution_blacklist_orders');
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
}

export function blacklistClientOrder(id: string) {
  if (!id || typeof id !== 'string' || !id.trim()) return;
  const cleanId = id.trim();
  try {
    const list = getClientDeletedOrders().filter(Boolean);
    if (!list.includes(cleanId)) {
      list.push(cleanId);
      localStorage.setItem('gmsolution_blacklist_orders', JSON.stringify(list));
    }
  } catch (err) {
    console.warn('Failed to save order blacklist to localStorage:', err);
  }
}

export function getClientDeletedShopeeOrders(): string[] {
  try {
    const data = localStorage.getItem('gmsolution_blacklist_shopee_orders');
    return data ? JSON.parse(data).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function blacklistClientShopeeOrder(id: string) {
  if (!id || typeof id !== 'string' || !id.trim()) return;
  const cleanId = id.trim();
  try {
    const list = getClientDeletedShopeeOrders().filter(Boolean);
    if (!list.includes(cleanId)) {
      list.push(cleanId);
      localStorage.setItem('gmsolution_blacklist_shopee_orders', JSON.stringify(list));
    }
  } catch (err) {
    console.warn('Failed to save shopee order blacklist to localStorage:', err);
  }
}

export function getClientDeletedMapsReviews(): string[] {
  try {
    const data = localStorage.getItem('gmsolution_blacklist_maps_reviews');
    return data ? JSON.parse(data).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function blacklistClientMapsReview(id: string) {
  if (!id || typeof id !== 'string' || !id.trim()) return;
  const cleanId = id.trim();
  try {
    const list = getClientDeletedMapsReviews().filter(Boolean);
    if (!list.includes(cleanId)) {
      list.push(cleanId);
      localStorage.setItem('gmsolution_blacklist_maps_reviews', JSON.stringify(list));
    }
  } catch (err) {
    console.warn('Failed to save maps review blacklist to localStorage:', err);
  }
}

// Helpers for clean status and notes serialization
export function serializeStatusAndNotes(
  notes: string | undefined, 
  status: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE' | undefined
): { status: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE'; notes: string } {
  let cleanNotes = (notes || '').trim();
  cleanNotes = cleanNotes.replace(/\[STATUS:(READY|SUDAH DIREKAP|PENDING|PROGRESS|DONE)\]/g, '').trim();
  const finalStatus: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE' = status || 'PROGRESS';
  return { status: finalStatus, notes: cleanNotes };
}

export function deserializeStatusAndNotes<T extends { notes?: string; status?: any }>(item: T): T {
  if (!item) return item;
  let status = item.status || 'PROGRESS';
  let notes = item.notes || '';

  if (typeof notes === 'string') {
    // If status is not explicitly set (or default PROGRESS) but notes had a legacy tag, derive status
    if (!item.status || item.status === 'PROGRESS') {
      if (notes.includes('[STATUS:DONE]')) {
        status = 'DONE';
      } else if (notes.includes('[STATUS:READY]')) {
        status = 'READY';
      } else if (notes.includes('[STATUS:SUDAH DIREKAP]')) {
        status = 'SUDAH DIREKAP';
      } else if (notes.includes('[STATUS:PENDING]')) {
        status = 'PENDING';
      }
    }
    // Always cleanly strip legacy status tags from notes
    notes = notes
      .replace(/\[STATUS:(READY|SUDAH DIREKAP|PENDING|PROGRESS|DONE)\]/g, '')
      .trim();
  }

  return {
    ...item,
    status,
    notes
  };
}

console.log(
  isSupabaseConfigured
    ? '⚡ GM Agency: Running with LIVE Supabase Integration'
    : '📦 GM Agency: Running with built-in Local Express/LocalStorage fallback'
);

// --- GENERIC NETWORK & LOCALSTORAGE FALLBACK ENGINE ---

async function safeFetch<T>(
  url: string,
  options?: RequestInit,
  fallbackStorageKey?: string,
  getDefaultData?: () => T
): Promise<T> {
  try {
    const separator = url.includes('?') ? '&' : '?';
    const cacheBusterUrl = `${url}${separator}_t=${Date.now()}`;
    const authHeaders = await getFreshAuthHeaders();
    const fetchOptions: RequestInit = {
      ...options,
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        ...authHeaders,
        ...(options?.headers || {})
      }
    };

    const response = await fetch(cacheBusterUrl, fetchOptions);
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const text = await response.text();
        const parsed = JSON.parse(text) as T;
        if (fallbackStorageKey) {
          try {
            localStorage.setItem(fallbackStorageKey, text);
          } catch (e) {
            console.warn('Failed to save fetch result to localStorage:', e);
          }
        }
        return parsed;
      } else {
        console.warn(`Response for ${url} is not JSON (got ${contentType}), falling back to LocalStorage.`);
      }
    } else {
      console.warn(`Server responded with status ${response.status} for ${url}, falling back to LocalStorage.`);
    }
  } catch (err) {
    console.warn(`Network request to ${url} failed, falling back to LocalStorage:`, err);
  }

  // LocalStorage Fallback Logic
  if (fallbackStorageKey) {
    const stored = localStorage.getItem(fallbackStorageKey);
    if (stored) {
      try {
        return JSON.parse(stored) as T;
      } catch {
        // ignore and fallback to default
      }
    }
    const defaultData = getDefaultData ? getDefaultData() : [] as unknown as T;
    localStorage.setItem(fallbackStorageKey, JSON.stringify(defaultData));
    return defaultData;
  }
  throw new Error(`Failed to request ${url} and no fallback storage available.`);
}

// Helper to compress and resize images to fit local storage limits (usually 5MB)
function compressAndResizeImage(file: File, maxWidth = 480, maxHeight = 360, quality = 0.65): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        // Calculate new dimensions keeping aspect ratio
        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(event.target?.result as string || '');
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);
        // Export as compressed JPEG to keep base64 string extremely small (~10KB - 30KB)
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrl);
      };
      img.onerror = () => {
        reject(new Error('Failed to load image for resizing'));
      };
      img.src = event.target?.result as string;
    };
    reader.onerror = () => {
      reject(new Error('Failed to read file'));
    };
    reader.readAsDataURL(file);
  });
}

// Self-healing function to prune/clean up any massive legacy base64 images or dummy Unsplash URLs from localStorage
function sanitizeLocalProductsList(list: Product[]): Product[] {
  let changed = false;
  const initialMap = new Map<string, Product>(INITIAL_PRODUCTS.map(p => [p.id, p]));

  const sanitized = list.map(product => {
    const initialProd = initialMap.get(product.id);
    const isDummyUnsplash = Boolean(product.image_url && product.image_url.includes('images.unsplash.com'));
    const isGiantBase64 = Boolean(product.image_url && product.image_url.startsWith('data:') && product.image_url.length > 100000);

    if ((isDummyUnsplash || isGiantBase64 || !product.image_url) && initialProd) {
      changed = true;
      return {
        ...product,
        image_url: initialProd.image_url,
        target_type: product.target_type || initialProd.target_type || 'link'
      };
    }
    if (isGiantBase64) {
      changed = true;
      return {
        ...product,
        image_url: INITIAL_PRODUCTS[0].image_url
      };
    }
    return product;
  });

  // Ensure wa-buzzer is present if migrating from legacy 8-product list
  if (!sanitized.some(p => p.id === 'wa-buzzer')) {
    const waBuzzer = initialMap.get('wa-buzzer');
    if (waBuzzer) {
      sanitized.push(waBuzzer);
      changed = true;
    }
  }

  if (changed) {
    try {
      localStorage.setItem('gmsolution_local_products', JSON.stringify(sanitized));
    } catch (e) {
      console.warn('Failed to save sanitized products list:', e);
    }
  }
  return sanitized;
}

// LocalStorage Persistence Helpers
function getLocalProducts(): Product[] {
  try {
    const stored = localStorage.getItem('gmsolution_local_products');
    if (stored) {
      const parsed = JSON.parse(stored) as Product[];
      return sanitizeLocalProductsList(parsed);
    }
  } catch (e) {
    console.error(e);
  }
  try {
    localStorage.setItem('gmsolution_local_products', JSON.stringify(INITIAL_PRODUCTS));
  } catch (e) {
    console.error('Failed to initialize local products:', e);
  }
  return INITIAL_PRODUCTS;
}

function updateLocalStorageProduct(product: Product) {
  let list: Product[] = [];
  try {
    list = getLocalProducts();
    const index = list.findIndex(p => p.id === product.id);
    if (index !== -1) {
      list[index] = product;
    } else {
      list.push(product);
    }
    localStorage.setItem('gmsolution_local_products', JSON.stringify(list));
  } catch (e) {
    console.error('Failed to update local storage product:', e);
    // If it failed because of quota, try sanitizing first
    try {
      const sanitized = sanitizeLocalProductsList(list);
      localStorage.setItem('gmsolution_local_products', JSON.stringify(sanitized));
    } catch (retryErr) {
      console.error('Failed to save even after sanitizing:', retryErr);
    }
  }
}

function deleteLocalStorageProduct(id: string) {
  try {
    const list = getLocalProducts();
    const filtered = list.filter(p => p.id !== id);
    localStorage.setItem('gmsolution_local_products', JSON.stringify(filtered));
  } catch (e) {
    console.error(e);
  }
}

function getLocalOrders(): Order[] {
  try {
    const stored = localStorage.getItem('gmsolution_local_orders');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return parsed.filter((o: any) => !isDummyOrder(o));
      }
    }
  } catch (e) {
    console.error(e);
  }
  localStorage.setItem('gmsolution_local_orders', JSON.stringify([]));
  return [];
}

function updateLocalStorageOrder(order: Order) {
  try {
    const list = getLocalOrders();
    const index = list.findIndex(o => o.id === order.id);
    if (index !== -1) {
      list[index] = order;
    } else {
      list.push(order);
    }
    localStorage.setItem('gmsolution_local_orders', JSON.stringify(list));
  } catch (e) {
    console.error(e);
  }
}

function deleteLocalStorageOrder(id: string) {
  if (!id || typeof id !== 'string' || !id.trim()) return;
  const cleanId = id.trim();
  try {
    const list = getLocalOrders();
    const filtered = list.filter(o => o.id !== cleanId);
    localStorage.setItem('gmsolution_local_orders', JSON.stringify(filtered));
  } catch (e) {
    console.error(e);
  }
}

function getLocalShopeeOrders(): ShopeeOrder[] {
  try {
    const stored = localStorage.getItem('gmsolution_local_shopee_orders');
    if (stored) return JSON.parse(stored);
  } catch (e) {
    console.error(e);
  }
  localStorage.setItem('gmsolution_local_shopee_orders', JSON.stringify([]));
  return [];
}

function updateLocalStorageShopeeOrder(order: ShopeeOrder) {
  try {
    const list = getLocalShopeeOrders();
    const index = list.findIndex(o => o.id === order.id);
    if (index !== -1) {
      list[index] = order;
    } else {
      list.push(order);
    }
    localStorage.setItem('gmsolution_local_shopee_orders', JSON.stringify(list));
  } catch (e) {
    console.error(e);
  }
}

function deleteLocalStorageShopeeOrder(id: string) {
  if (!id || typeof id !== 'string' || !id.trim()) return;
  const cleanId = id.trim();
  try {
    const list = getLocalShopeeOrders();
    const filtered = list.filter(o => o.id !== cleanId);
    localStorage.setItem('gmsolution_local_shopee_orders', JSON.stringify(filtered));
  } catch (e) {
    console.error(e);
  }
}

export function parseReviewerAccounts(input: any): string[] {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input
      .map(a => (typeof a === 'string' ? a.trim() : (a && (a.name || a.account)) ? String(a.name || a.account).trim() : String(a).trim()))
      .filter(a => a.length > 0 && a !== '[object Object]');
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parseReviewerAccounts(parsed);
      if (typeof parsed === 'string') return parseReviewerAccounts(parsed);
    } catch {}
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const inner = trimmed.slice(1, -1).trim();
      if (!inner) return [];
      const items = inner.split(',').map(s => s.trim().replace(/^["']|["']$/g, ''));
      return items.filter(s => s.length > 0);
    }
    if (trimmed.includes(',')) {
      return trimmed.split(',').map(s => s.trim()).filter(s => s.length > 0);
    }
    return [trimmed];
  }
  return [];
}

export function normalizeMapsReview(item: any): MapsReview {
  if (!item) return item;
  const accounts = parseReviewerAccounts(item.reviewer_accounts);
  const withStatusNotes = deserializeStatusAndNotes(item);

  return {
    ...withStatusNotes,
    id: String(item.id || ''),
    client_name: String(item.client_name || ''),
    maps_link: String(item.maps_link || ''),
    store_name: String(item.store_name || ''),
    target_count: Number(item.target_count) || 0,
    reviewer_accounts: accounts,
    proof_link: String(item.proof_link || ''),
    notes: String(withStatusNotes.notes || ''),
    review_type: (item.review_type as any) || 'G_MAPS',
    order_kind: item.order_kind || (item.id && String(item.id).startsWith('rep-') ? 'REPORT' : 'REVIEW'),
    payment_status: item.payment_status || ((item.id && String(item.id).startsWith('rep-')) ? 'UNPAID' : ''),
    created_by: String(item.created_by || ''),
    created_at: item.created_at || item.createdAt || new Date().toISOString()
  };
}

function getLocalMapsReviews(): MapsReview[] {
  try {
    const stored = localStorage.getItem('gmsolution_local_maps_reviews');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return parsed.map(normalizeMapsReview);
      }
    }
  } catch (e) {
    console.error('Error reading local maps_reviews:', e);
  }
  return [];
}

export function updateLocalStorageMapsReview(review: MapsReview) {
  try {
    const normalized = normalizeMapsReview(review);
    const list = getLocalMapsReviews();
    const index = list.findIndex(r => r.id === normalized.id);
    if (index !== -1) {
      list[index] = normalized;
    } else {
      list.push(normalized);
    }
    localStorage.setItem('gmsolution_local_maps_reviews', JSON.stringify(list));
  } catch (e) {
    console.error('Error updating local maps_reviews:', e);
  }
}

function deleteLocalStorageMapsReview(id: string) {
  if (!id || typeof id !== 'string' || !id.trim()) return;
  const cleanId = id.trim();
  try {
    const list = getLocalMapsReviews();
    const filtered = list.filter(r => r.id !== cleanId);
    localStorage.setItem('gmsolution_local_maps_reviews', JSON.stringify(filtered));
  } catch (e) {
    console.error(e);
  }
}


// --- DB OPERATION ADAPTERS ---

// Helper to query Supabase with primary table name and alternative fallback table name
async function fetchSupabaseTableWithFallback<T = any>(
  primaryTable: string,
  fallbackTable: string,
  orderBy: string = 'created_at',
  ascending: boolean = false,
  forceRefresh: boolean = false,
  limit: number = 50000,
  selectColumns: string = '*'
): Promise<T[]> {
  if (!isSupabaseConfigured || !supabase || supabaseFailed) return [];

  // Try primary table first
  try {
    const data = await fetchAllSupabaseRows<T>(supabase, primaryTable, orderBy, ascending, forceRefresh, limit, selectColumns);
    if (data && data.length > 0) return data;
  } catch (err: any) {
    if (isSupabaseQuotaError(err)) {
      supabaseFailed = true;
      return [];
    }
  }

  // If primary returned empty or error, try fallback table
  if (fallbackTable && fallbackTable !== primaryTable) {
    try {
      const data = await fetchAllSupabaseRows<T>(supabase, fallbackTable, orderBy, ascending, forceRefresh, limit, selectColumns);
      if (data && data.length > 0) return data;
    } catch (err: any) {
      if (isSupabaseQuotaError(err)) {
        supabaseFailed = true;
      }
    }
  }

  return [];
}

// Helper to read/write catalog products manifest in Supabase Storage (katalog-image/catalog-products.json)
async function fetchCatalogProductsFromSupabase(): Promise<Product[] | null> {
  if (!catalogSupabase) return null;

  // 1. Try public.products table first if created in Supabase
  try {
    const { data, error } = await catalogSupabase
      .from('products')
      .select('*')
      .order('created_at', { ascending: true });
    if (!error && Array.isArray(data) && data.length > 0) {
      return sanitizeLocalProductsList(data as Product[]);
    }
  } catch {}

  // 2. Read catalog-products.json from bucket 'katalog-image' on reonysrsoaepzykwwfzw
  try {
    const { data: pubData } = catalogSupabase.storage
      .from(CATALOG_BUCKET_NAME)
      .getPublicUrl(CATALOG_MANIFEST_FILE);
    if (pubData?.publicUrl) {
      const res = await fetch(`${pubData.publicUrl}?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const parsed = await res.json();
        if (Array.isArray(parsed) && parsed.length > 0) {
          return sanitizeLocalProductsList(parsed as Product[]);
        }
      }
    }
  } catch (err) {
    console.warn('Failed to fetch catalog-products.json from Supabase Storage:', err);
  }

  return null;
}

async function syncCatalogProductsToSupabase(products: Product[]): Promise<void> {
  if (!catalogSupabase || !Array.isArray(products)) return;

  // 1. Upload/upsert catalog-products.json in bucket 'katalog-image'
  try {
    const blob = new Blob([JSON.stringify(products, null, 2)], { type: 'application/json' });
    await catalogSupabase.storage
      .from(CATALOG_BUCKET_NAME)
      .upload(CATALOG_MANIFEST_FILE, blob, {
        contentType: 'application/json',
        cacheControl: '0',
        upsert: true
      });
  } catch (err) {
    console.warn('Failed to sync catalog-products.json to Supabase Storage:', err);
  }

  // 2. Also attempt upsert to public.products table if it exists
  try {
    await catalogSupabase.from('products').upsert(products, { onConflict: 'id' });
  } catch {}
}

// 1. PRODUCTS (Synced with Supabase Storage 'katalog-image' on reonysrsoaepzykwwfzw + Express API + LocalStorage)
export async function dbGetProducts(limit: number = 500, _forceRefresh: boolean = false): Promise<Product[]> {
  // 1. Try cloud catalog on reonysrsoaepzykwwfzw first
  const cloudProducts = await fetchCatalogProductsFromSupabase();
  if (cloudProducts && cloudProducts.length > 0) {
    try {
      localStorage.setItem('gmsolution_local_products', JSON.stringify(cloudProducts));
    } catch {}
    return cloudProducts.slice(0, limit);
  }

  // 2. Fallback to Express API / LocalStorage
  const localOrApi = await safeFetch<Product[]>(
    `/api/products?limit=${limit}`,
    undefined,
    'gmsolution_local_products',
    () => INITIAL_PRODUCTS
  );
  return sanitizeLocalProductsList(localOrApi);
}

export async function dbCreateProduct(product: Partial<Product>): Promise<Product> {
  const slugId = product.id || (product.name
    ? product.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) + '-' + Date.now().toString().slice(-4)
    : 'prod-' + Date.now().toString().slice(-6));

  const newProduct: Product = {
    id: slugId,
    name: product.name || '',
    name_en: product.name_en || '',
    description: product.description || '',
    description_en: product.description_en || '',
    price: Number(product.price) || 0,
    image_url: product.image_url || INITIAL_PRODUCTS[0].image_url,
    whatsapp_number: product.whatsapp_number || '+6285921095666',
    target_type: product.target_type || 'link',
    created_at: product.created_at || new Date().toISOString()
  };

  let savedProduct = newProduct;

  try {
    const response = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(newProduct),
    });
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const data = await response.json();
        savedProduct = data as Product;
      }
    }
  } catch (err) {
    console.warn('Failed to save product to local API, saving to Supabase & LocalStorage:', err);
  }

  updateLocalStorageProduct(savedProduct);
  const currentList = getLocalProducts();
  await syncCatalogProductsToSupabase(currentList);
  return savedProduct;
}

export async function dbUpdateProduct(id: string, product: Partial<Product>): Promise<Product> {
  let updatedProduct: Product | null = null;

  try {
    const response = await fetch(`/api/products/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(product),
    });
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const data = await response.json();
        updatedProduct = data as Product;
        updateLocalStorageProduct(updatedProduct);
      }
    }
  } catch (err) {
    console.warn('Failed to update product via API, falling back to Supabase & LocalStorage:', err);
  }

  const list = getLocalProducts();
  const index = list.findIndex(p => p.id === id);
  if (index !== -1) {
    const merged = {
      ...list[index],
      ...(updatedProduct || {}),
      ...product,
      price: product.price !== undefined ? Number(product.price) : list[index].price
    } as Product;
    list[index] = merged;
    try {
      localStorage.setItem('gmsolution_local_products', JSON.stringify(list));
    } catch (e) {
      console.warn('Failed to save updated products list to localStorage:', e);
    }
    await syncCatalogProductsToSupabase(list);
    return merged;
  }

  if (updatedProduct) {
    const currentList = getLocalProducts();
    await syncCatalogProductsToSupabase(currentList);
    return updatedProduct;
  }

  throw new Error('Product not found');
}

export async function dbDeleteProduct(id: string): Promise<boolean> {
  try {
    await fetch(`/api/products/${id}`, {
      method: 'DELETE',
      headers: { ...getAuthHeaders() },
    });
  } catch (err) {
    console.warn('Failed to delete product via API, deleting from Supabase & LocalStorage:', err);
  }

  deleteLocalStorageProduct(id);
  const updatedList = getLocalProducts();
  await syncCatalogProductsToSupabase(updatedList);
  try {
    if (catalogSupabase) {
      await catalogSupabase.from('products').delete().eq('id', id);
    }
  } catch {}
  return true;
}

export const HERO_STATS_MANIFEST_FILE = 'hero-stats.json';
export const HERO_STATS_STORAGE_KEY = 'gm_hero_stats_cms';

export const DEFAULT_HERO_STATS: HeroStatsConfig = {
  deliveryLabel: 'TOTAL DELIVERY',
  deliveryValue: '250K+',
  deliverySublabel: 'Delivery Completed',
  deliveryTrendText: '99.8% Success Rate',
  customersLabel: 'CUSTOMERS',
  customersValue: '2500+',
  customersSublabel: 'Active Customers',
  customersTrendText: '4.9/5 Client Rating',
  enableCountUpAnimation: true,
  enableLivePulse: true,
};

export function getLocalHeroStats(): HeroStatsConfig {
  try {
    const raw = localStorage.getItem(HERO_STATS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return { ...DEFAULT_HERO_STATS, ...parsed };
      }
    }
  } catch {}
  return { ...DEFAULT_HERO_STATS };
}

export async function dbGetHeroStats(): Promise<HeroStatsConfig> {
  // 1. Try cloud manifest in katalog-image/hero-stats.json on reonysrsoaepzykwwfzw
  if (catalogSupabase) {
    try {
      const { data: pubData } = catalogSupabase.storage
        .from(CATALOG_BUCKET_NAME)
        .getPublicUrl(HERO_STATS_MANIFEST_FILE);
      if (pubData?.publicUrl) {
        const res = await fetch(`${pubData.publicUrl}?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          const parsed = await res.json();
          if (parsed && typeof parsed === 'object' && parsed.deliveryValue) {
            const merged = { ...DEFAULT_HERO_STATS, ...parsed };
            try {
              localStorage.setItem(HERO_STATS_STORAGE_KEY, JSON.stringify(merged));
            } catch {}
            return merged;
          }
        }
      }
    } catch {}
  }

  // 2. Fallback to Express API / LocalStorage
  try {
    const res = await fetch(`/api/hero-stats?_t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const parsed = await res.json();
        if (parsed && typeof parsed === 'object' && parsed.deliveryValue) {
          const merged = { ...DEFAULT_HERO_STATS, ...parsed };
          try {
            localStorage.setItem(HERO_STATS_STORAGE_KEY, JSON.stringify(merged));
          } catch {}
          return merged;
        }
      }
    }
  } catch {}

  return getLocalHeroStats();
}

export async function dbSaveHeroStats(config: Partial<HeroStatsConfig>): Promise<HeroStatsConfig> {
  const current = getLocalHeroStats();
  const updated: HeroStatsConfig = {
    ...DEFAULT_HERO_STATS,
    ...current,
    ...config,
    updated_at: new Date().toISOString()
  };

  try {
    localStorage.setItem(HERO_STATS_STORAGE_KEY, JSON.stringify(updated));
  } catch {}

  // 1. Save to Express API
  try {
    await fetch('/api/hero-stats', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(updated)
    });
  } catch (err) {
    console.warn('Failed to save hero-stats via API:', err);
  }

  // 2. Sync to Supabase Storage bucket 'katalog-image/hero-stats.json'
  if (catalogSupabase) {
    try {
      const blob = new Blob([JSON.stringify(updated, null, 2)], { type: 'application/json' });
      await catalogSupabase.storage
        .from(CATALOG_BUCKET_NAME)
        .upload(HERO_STATS_MANIFEST_FILE, blob, {
          contentType: 'application/json',
          cacheControl: '0',
          upsert: true
        });
    } catch (err) {
      console.warn('Failed to sync hero-stats.json to Supabase Storage:', err);
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gm-hero-stats-updated', { detail: updated }));
  }

  return updated;
}



// 2. ORDERS (Persisted on server via cloud storage + orders table + local fallback)
export async function dbGetOrders(limit: number = 10000, _forceRefresh: boolean = false): Promise<Order[]> {
  const deletedOrders = getClientDeletedOrders();
  const response = await requestWithSessionFallback(`/api/orders?limit=${limit}&_t=${Date.now()}`, {
    cache: 'no-store',
    headers: {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
    },
  });

  if (!response.ok) {
    let errMsg = `Gagal memuat pesanan web (HTTP ${response.status}).`;
    try {
      const errBody = await response.json();
      if (errBody?.error) errMsg = errBody.error;
    } catch {}
    throw new Error(errMsg);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('Respon server pesanan web tidak valid.');
  }

  const data = ((await response.json()) as Order[]).filter(
    o => o && o.id !== 'ord-233232' && o.created_by !== '__DELETED__' && !deletedOrders.includes(o.id) && !isDummyOrder(o)
  );
  try {
    localStorage.setItem('gmsolution_local_orders', JSON.stringify(data));
  } catch {}
  return data;
}

export async function dbCreateOrder(orderData: Partial<Order>): Promise<Order> {
  const orderId = orderData.id || 'ord-' + Date.now().toString().slice(-6);
  const completeOrder: Order = {
    id: orderId,
    product_id: orderData.product_id || '',
    product_name: orderData.product_name || '',
    buyer_name: orderData.buyer_name || '',
    phone_number: orderData.phone_number || '',
    notes: orderData.notes || '',
    target_link: orderData.target_link || '',
    target_spam_phone: orderData.target_spam_phone || '',
    quantity: Number(orderData.quantity) || 1,
    total_price: Number(orderData.total_price) || 0,
    payment_status: orderData.payment_status || 'PENDING',
    created_at: orderData.created_at || new Date().toISOString()
  };

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(completeOrder),
      });

      const contentType = response.headers.get('content-type') || '';
      if (response.ok && contentType.includes('application/json')) {
        const data = (await response.json()) as Order;
        const returnedId = String(data.id || '');
        if (returnedId.startsWith('map-')) {
          clearSupabaseCache('maps_orders');
          clearSupabaseCache('maps_order');
          clearSupabaseCache('maps_reviews');
        } else if (returnedId.startsWith('shp-')) {
          clearSupabaseCache('shopee_orders');
          clearSupabaseCache('shopee-orders');
        } else if (returnedId.startsWith('rep-')) {
          clearSupabaseCache('report_maps');
        } else {
          updateLocalStorageOrder(data);
        }
        return data;
      }

      let serverErr = `Gagal menyimpan pesanan ke server (HTTP ${response.status}).`;
      if (contentType.includes('application/json')) {
        try {
          const errJson = await response.json();
          if (errJson?.error) serverErr = errJson.error;
        } catch {}
      }
      lastError = new Error(serverErr);
      if (response.status >= 400 && response.status < 500) {
        break;
      }
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err || 'Gagal terhubung ke server.'));
    }

    if (attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  throw lastError || new Error('Gagal menyimpan pesanan ke server. Silakan coba lagi.');
}

export async function dbUpdateOrder(id: string, orderData: Partial<Order>): Promise<Order> {
  const response = await requestWithSessionFallback(`/api/orders/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(orderData),
  });

  if (!response.ok) {
    let errMsg = `Gagal memperbarui pesanan (HTTP ${response.status}).`;
    try {
      const errBody = await response.json();
      if (errBody?.error) errMsg = errBody.error;
    } catch {}
    throw new Error(errMsg);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('Respon server tidak valid saat memperbarui pesanan.');
  }

  const data = (await response.json()) as Order;
  updateLocalStorageOrder(data);
  return data;
}

export async function dbDeleteOrder(id: string): Promise<boolean> {
  if (!id || typeof id !== 'string' || !id.trim()) {
    console.warn('dbDeleteOrder called with invalid ID:', id);
    return false;
  }
  const cleanId = id.trim();
  const response = await requestWithSessionFallback(`/api/orders/${encodeURIComponent(cleanId)}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    let errMsg = `Gagal menghapus pesanan (HTTP ${response.status}).`;
    try {
      const errBody = await response.json();
      if (errBody?.error) errMsg = errBody.error;
    } catch {}
    throw new Error(errMsg);
  }

  blacklistClientOrder(cleanId);
  deleteLocalStorageOrder(cleanId);
  return true;
}


// 3. STATS
export async function dbGetDashboardStats(): Promise<DashboardStats> {
  try {
    const products = await dbGetProducts();
    const orders = await dbGetOrders();

    const totalOrders = orders.length;
    const totalRevenue = orders
      .filter(o => o.payment_status === 'PAID')
      .reduce((sum, o) => sum + (o.total_price || 0), 0);
    
    const pendingOrders = orders.filter(o => o.payment_status === 'PENDING').length;
    const completedOrders = orders.filter(o => o.payment_status === 'PAID').length;

    const revenueMap: Record<string, number> = {};
    orders
      .filter(o => o.payment_status === 'PAID')
      .forEach(o => {
        revenueMap[o.product_name] = (revenueMap[o.product_name] || 0) + (o.total_price || 0);
      });
    
    const revenueByProduct = Object.entries(revenueMap).map(([name, value]) => ({
      name,
      value
    }));

    const recentOrders = [...orders]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 10);

    return {
      totalOrders,
      totalRevenue,
      pendingOrders,
      completedOrders,
      revenueByProduct,
      recentOrders
    };
  } catch (err) {
    console.error('Failed to compute local stats fallback:', err);
  }

  return {
    totalOrders: 0,
    totalRevenue: 0,
    pendingOrders: 0,
    completedOrders: 0,
    revenueByProduct: [],
    recentOrders: []
  };
}


// 4. SHOPEE ORDERS (Targeting Supabase table 'shopee_orders' & fallback 'shopee-orders')
export async function dbGetShopeeOrders(limit: number = 50000, forceRefresh: boolean = false): Promise<ShopeeOrder[]> {
  const deletedShopee = getClientDeletedShopeeOrders();
  let list: ShopeeOrder[] = [];

  const shopeeCols = 'id,order_type,store_name,buyer_name,service_type,quantity,target_link,notes,formatted_text,worker_id,work_order,status,created_by,created_at';

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    list = await fetchSupabaseTableWithFallback<ShopeeOrder>('shopee_orders', 'shopee-orders', 'created_at', false, forceRefresh, limit, shopeeCols);
  }

  if (list.length === 0) {
    list = await safeFetch<ShopeeOrder[]>(
      `/api/shopee_orders?limit=${limit}`,
      undefined,
      'gmsolution_local_shopee_orders',
      () => []
    );
  }

  const filtered = list.filter(o => o.created_by !== '__DELETED__' && !deletedShopee.includes(o.id));
  const deserialized = filtered.map(o => {
    const withStatusNotes = deserializeStatusAndNotes(o);
    withStatusNotes.formatted_text = getShopeeOrderFormattedText(withStatusNotes);
    return withStatusNotes;
  });
  try {
    localStorage.setItem('gmsolution_local_shopee_orders', JSON.stringify(deserialized));
  } catch {}
  return deserialized;
}

export async function dbCreateShopeeOrder(orderData: Partial<ShopeeOrder>): Promise<ShopeeOrder> {
  const orderId = orderData.id || 'shp-' + Date.now().toString().slice(-6);

  console.log('⚡ [DEBUG SUPABASE dbCreateShopeeOrder] CALLED');
  console.log('[DEBUG SUPABASE dbCreateShopeeOrder] Input orderData.created_by:', orderData.created_by);

  let creator = orderData.created_by?.trim() ? getSlotIndicatorName(orderData.created_by.trim()) : '';
  const verified = await resolveActiveInputerIdentity();
  if (verified) {
    creator = verified;
  } else if (!creator) {
    creator = 'owner';
  }

  console.log('[DEBUG SUPABASE dbCreateShopeeOrder] Resolved final creator:', creator);

  const completeOrder: ShopeeOrder = {
    id: orderId,
    order_type: orderData.order_type || 'REPORT_ALL_SOSMED',
    store_name: orderData.store_name || '',
    buyer_name: orderData.buyer_name || '',
    service_type: orderData.service_type || '',
    quantity: Number(orderData.quantity) || 1,
    target_link: orderData.target_link || '',
    notes: orderData.notes || '',
    formatted_text: orderData.formatted_text || '',
    worker_id: orderData.worker_id || '',
    work_order: orderData.work_order || '',
    created_at: orderData.created_at || new Date().toISOString(),
    status: orderData.status || 'PENDING',
    created_by: creator
  };
  completeOrder.formatted_text = getShopeeOrderFormattedText(completeOrder);

  const { status: dbStatus, notes: dbNotes } = serializeStatusAndNotes(completeOrder.notes, completeOrder.status);
  const dbOrder = {
    ...completeOrder,
    status: dbStatus,
    notes: dbNotes
  };

  console.log('[DEBUG SUPABASE dbCreateShopeeOrder] Submitting to Supabase with payload created_by =', dbOrder.created_by);

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    for (const tbl of ['shopee_orders', 'shopee-orders']) {
      try {
        const { data, error } = await supabase
          .from(tbl)
          .insert([dbOrder])
          .select()
          .single();
        if (!error && data) {
          clearSupabaseCache(tbl);
          const result = deserializeStatusAndNotes(data as ShopeeOrder);
          updateLocalStorageShopeeOrder(result);
          return result;
        }
      } catch (err) {
        if (isSupabaseQuotaError(err)) supabaseFailed = true;
      }
    }
  }

  try {
    const response = await fetch('/api/shopee_orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(dbOrder)
    });
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const data = await response.json();
        updateLocalStorageShopeeOrder(data);
        const result = deserializeStatusAndNotes(data as ShopeeOrder);
        return result;
      }
    }
  } catch (err) {
    console.warn('Failed to save Shopee order via API, saving to LocalStorage:', err);
  }

  updateLocalStorageShopeeOrder(dbOrder);
  return completeOrder;
}

export async function dbSaveSheetAssignment(
  id: string, field: 'work_order' | 'worker_id', value: string, previous: string,
): Promise<string> {
  const response = await requestWithCurrentSession(`/api/shopee_orders/${encodeURIComponent(id)}/sheet-assignment`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ field, value, previous }),
  });
  if (response.status === 401) throw new Error('Sesi login berakhir. Masuk lagi untuk menyimpan.');
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.value !== 'string') {
    throw new Error(result?.error || 'Spreadsheet belum mengonfirmasi perubahan.');
  }
  clearSupabaseCache('shopee_orders');
  clearSupabaseCache('shopee-orders');
  return result.value;
}

export async function dbUpdateShopeeOrder(id: string, orderData: Partial<ShopeeOrder>): Promise<ShopeeOrder> {
  clearSupabaseCache('shopee_orders');
  clearSupabaseCache('shopee-orders');
  let currentItem: ShopeeOrder | null = null;
  const list = getLocalShopeeOrders();
  const ex = list.find(o => o.id === id);
  if (ex) {
    currentItem = deserializeStatusAndNotes(ex);
  }

  const finalData = { ...orderData };
  if (orderData.status !== undefined || orderData.notes !== undefined) {
    const notesToUse = orderData.notes !== undefined ? orderData.notes : (currentItem?.notes || '');
    const statusToUse = orderData.status !== undefined ? orderData.status : (currentItem?.status || 'PENDING');
    const { status: dbStatus, notes: dbNotes } = serializeStatusAndNotes(notesToUse, statusToUse);
    finalData.status = dbStatus;
    finalData.notes = dbNotes;
  }
  if (!finalData.formatted_text && currentItem) {
    const merged = { ...currentItem, ...finalData };
    finalData.formatted_text = getShopeeOrderFormattedText(merged);
  }

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    for (const tbl of ['shopee_orders', 'shopee-orders']) {
      try {
        const { data, error } = await supabase
          .from(tbl)
          .update(finalData)
          .eq('id', id)
          .select()
          .single();
        if (!error && data) {
          clearSupabaseCache(tbl);
          const result = deserializeStatusAndNotes(data as ShopeeOrder);
          updateLocalStorageShopeeOrder(result);
          return result;
        }
      } catch (err) {
        if (isSupabaseQuotaError(err)) supabaseFailed = true;
      }
    }
  }

  try {
    const response = await fetch(`/api/shopee_orders/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(finalData)
    });
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const data = await response.json();
        updateLocalStorageShopeeOrder(data);
        const result = deserializeStatusAndNotes(data as ShopeeOrder);
        return result;
      }
    }
  } catch (err) {
    console.warn('Failed to update Shopee order via API, falling back to LocalStorage:', err);
  }

  if (ex) {
    const updated = {
      ...ex,
      ...finalData
    } as ShopeeOrder;
    updateLocalStorageShopeeOrder(updated);
    const result = deserializeStatusAndNotes(updated);
    return result;
  }
  throw new Error('Shopee order not found in local storage fallback');
}

export async function dbDeleteShopeeOrder(id: string): Promise<boolean> {
  if (!id || typeof id !== 'string' || !id.trim()) {
    console.warn('dbDeleteShopeeOrder called with invalid ID:', id);
    return false;
  }
  const cleanId = id.trim();
  clearSupabaseCache('shopee_orders');
  clearSupabaseCache('shopee-orders');
  blacklistClientShopeeOrder(cleanId);

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    for (const tbl of ['shopee_orders', 'shopee-orders']) {
      try {
        await supabase
          .from(tbl)
          .update({ created_by: '__DELETED__' })
          .eq('id', cleanId);

        await supabase
          .from(tbl)
          .delete()
          .eq('id', cleanId);
      } catch {}
    }
  }

  deleteLocalStorageShopeeOrder(cleanId);

  try {
    await fetch(`/api/shopee_orders/${cleanId}`, {
      method: 'DELETE'
    });
  } catch (err) {
    console.warn('Failed to delete Shopee order via API:', err);
  }

  return true;
}


// 5. MAPS REVIEWS / MAPS ORDERS (Targeting Supabase table 'maps_orders' & fallback 'maps_order', 'maps_reviews')
export async function dbGetMapsReviews(limit: number = 50000, forceRefresh: boolean = false): Promise<MapsReview[]> {
  const deletedMaps = getClientDeletedMapsReviews();
  let list: MapsReview[] = [];

  // Safe column selection for maps_orders (excluding order_kind which does not exist in maps_orders schema)
  const safeMapsCols = 'id, store_name, client_name, review_type, target_count, maps_link, notes, proof_link, status, payment_status, created_by, created_at, reviewer_accounts, updated_at';

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    list = await fetchSupabaseTableWithFallback<MapsReview>('maps_orders', 'maps_order', 'created_at', false, forceRefresh, limit, safeMapsCols);
    if (list.length === 0) {
      list = await fetchSupabaseTableWithFallback<MapsReview>('maps_reviews', 'maps_orders', 'created_at', false, forceRefresh, limit, safeMapsCols);
    }
  }

  if (list.length === 0) {
    const rawList = await safeFetch<MapsReview[]>(
      `/api/maps_orders?limit=${limit}`,
      undefined,
      'gmsolution_local_maps_reviews',
      () => []
    );
    if (Array.isArray(rawList)) {
      list = rawList.map(normalizeMapsReview);
    }
  }

  const filtered = list.filter(o => o.created_by !== '__DELETED__' && !deletedMaps.includes(o.id));
  const finalNormalized = filtered.map(normalizeMapsReview);

  try {
    localStorage.setItem('gmsolution_local_maps_reviews', JSON.stringify(finalNormalized));
  } catch {}

  return finalNormalized;
}

export async function dbCreateMapsReview(reviewData: Partial<MapsReview>): Promise<MapsReview> {
  const mapId = reviewData.id || 'map-' + Date.now().toString().slice(-6);
  const rawAccounts = Array.isArray(reviewData.reviewer_accounts) ? reviewData.reviewer_accounts : [];
  const cleanAccounts = rawAccounts
    .map(a => (typeof a === 'string' ? a.trim() : String(a).trim()))
    .filter(a => a.length > 0);

  console.log('⚡ [DEBUG SUPABASE dbCreateMapsReview] CALLED');
  console.log('[DEBUG SUPABASE dbCreateMapsReview] Input reviewData.created_by:', reviewData.created_by);

  let creator = reviewData.created_by?.trim() ? getSlotIndicatorName(reviewData.created_by.trim()) : '';
  const verified = await resolveActiveInputerIdentity();
  if (verified) {
    creator = verified;
  } else if (!creator) {
    creator = 'owner';
  }

  console.log('[DEBUG SUPABASE dbCreateMapsReview] Resolved final creator:', creator);

  const completeReview: MapsReview = {
    id: mapId,
    client_name: reviewData.client_name || '',
    maps_link: reviewData.maps_link || '',
    target_count: Number(reviewData.target_count) || 0,
    reviewer_accounts: cleanAccounts,
    proof_link: reviewData.proof_link || '',
    status: reviewData.status || 'PENDING',
    created_at: reviewData.created_at || new Date().toISOString(),
    store_name: reviewData.store_name || '',
    notes: reviewData.notes || '',
    review_type: reviewData.review_type || 'G_MAPS',
    created_by: creator,
    payment_status: reviewData.payment_status || 'UNPAID',
    order_kind: reviewData.order_kind || (String(mapId).startsWith('rep-') ? 'REPORT' : 'REVIEW')
  };

  const { status: dbStatus, notes: dbNotes } = serializeStatusAndNotes(completeReview.notes, completeReview.status);
  const dbReview = {
    ...completeReview,
    status: dbStatus,
    notes: dbNotes
  };

  console.log('[DEBUG SUPABASE dbCreateMapsReview] Submitting to Supabase with payload created_by =', dbReview.created_by);

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    for (const tbl of ['maps_orders', 'maps_order', 'maps_reviews']) {
      try {
        const payloadToSend: any = { ...dbReview };
        delete payloadToSend.order_kind; // Avoid column not found error in maps_orders
        const { data, error } = await supabase
          .from(tbl)
          .insert([payloadToSend])
          .select()
          .single();
        if (!error && data) {
          clearSupabaseCache(tbl);
          const result = normalizeMapsReview({ ...data, order_kind: completeReview.order_kind });
          updateLocalStorageMapsReview(result);
          return result;
        }
      } catch (err) {
        if (isSupabaseQuotaError(err)) supabaseFailed = true;
      }
    }
  }

  try {
    const response = await fetch('/api/maps_orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(dbReview)
    });
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const data = await response.json();
        const result = normalizeMapsReview(data);
        updateLocalStorageMapsReview(result);
        return result;
      }
    }
  } catch (err) {
    console.warn('Failed to create Maps review via API, saving to LocalStorage:', err);
  }

  const localResult = normalizeMapsReview(dbReview);
  updateLocalStorageMapsReview(localResult);
  return localResult;
}

export async function dbUpdateMapsReview(id: string, reviewData: Partial<MapsReview>): Promise<MapsReview> {
  clearSupabaseCache('maps_orders');
  clearSupabaseCache('maps_order');
  clearSupabaseCache('maps_reviews');
  let currentItem: MapsReview | null = null;
  const list = getLocalMapsReviews().map(normalizeMapsReview);
  const ex = list.find(r => r.id === id);
  if (ex) {
    currentItem = ex;
  }

  const finalData: any = { ...reviewData };
  if (reviewData.status !== undefined || reviewData.notes !== undefined) {
    const notesToUse = reviewData.notes !== undefined ? reviewData.notes : (currentItem?.notes || '');
    const statusToUse = reviewData.status !== undefined ? reviewData.status : (currentItem?.status || 'PENDING');
    const { status: dbStatus, notes: dbNotes } = serializeStatusAndNotes(notesToUse, statusToUse);
    finalData.status = dbStatus;
    finalData.notes = dbNotes;
  }

  if (reviewData.reviewer_accounts !== undefined) {
    finalData.reviewer_accounts = parseReviewerAccounts(reviewData.reviewer_accounts);
  }

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    for (const tbl of ['maps_orders', 'maps_order', 'maps_reviews']) {
      try {
        const payloadToSend: any = { ...finalData };
        delete payloadToSend.order_kind; // Avoid column not found error in maps_orders
        const { data, error } = await supabase
          .from(tbl)
          .update(payloadToSend)
          .eq('id', id)
          .select()
          .single();
        if (!error && data) {
          clearSupabaseCache(tbl);
          const result = normalizeMapsReview({ ...data, order_kind: finalData.order_kind || currentItem?.order_kind });
          if (Array.isArray(finalData.reviewer_accounts) && finalData.reviewer_accounts.length > result.reviewer_accounts.length) {
            result.reviewer_accounts = finalData.reviewer_accounts;
          }
          updateLocalStorageMapsReview(result);
          return result;
        }
      } catch (err) {
        if (isSupabaseQuotaError(err)) supabaseFailed = true;
      }
    }
  }

  try {
    const response = await fetch(`/api/maps_orders/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(finalData)
    });
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const data = await response.json();
        const result = normalizeMapsReview(data);
        if (Array.isArray(finalData.reviewer_accounts) && finalData.reviewer_accounts.length > result.reviewer_accounts.length) {
          result.reviewer_accounts = finalData.reviewer_accounts;
        }
        updateLocalStorageMapsReview(result);
        return result;
      }
    }
  } catch (err) {
    console.warn('Failed to update Maps review via API, falling back to LocalStorage:', err);
  }

  if (ex) {
    const updated = normalizeMapsReview({
      ...ex,
      ...finalData
    });
    updateLocalStorageMapsReview(updated);
    return updated;
  }

  const fallback = normalizeMapsReview({
    id,
    ...(currentItem || {}),
    ...finalData
  });
  updateLocalStorageMapsReview(fallback);
  return fallback;
}

export async function dbDeleteMapsReview(id: string): Promise<boolean> {
  if (!id || typeof id !== 'string' || !id.trim()) {
    console.warn('dbDeleteMapsReview called with invalid ID:', id);
    return false;
  }
  const cleanId = id.trim();
  clearSupabaseCache('maps_orders');
  clearSupabaseCache('maps_order');
  clearSupabaseCache('maps_reviews');
  blacklistClientMapsReview(cleanId);

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    for (const tbl of ['maps_orders', 'maps_order', 'maps_reviews']) {
      try {
        await supabase
          .from(tbl)
          .update({ created_by: '__DELETED__' })
          .eq('id', cleanId);

        await supabase
          .from(tbl)
          .delete()
          .eq('id', cleanId);
      } catch {}
    }
  }

  deleteLocalStorageMapsReview(cleanId);

  try {
    await fetch(`/api/maps_orders/${cleanId}`, {
      method: 'DELETE',
      headers: { ...getAuthHeaders() }
    });
  } catch (err) {
    console.warn('Failed to delete Maps review via API:', err);
  }

  return true;
}


export async function dbGetShopeeOrderById(id: string): Promise<ShopeeOrder | null> {
  const localList = getLocalShopeeOrders();
  const cached = localList.find(o => o.id === id);
  if (cached) return deserializeStatusAndNotes(cached);

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    for (const tbl of ['shopee_orders', 'shopee-orders']) {
      try {
        const { data, error } = await supabase.from(tbl).select('*').eq('id', id).single();
        if (!error && data) {
          return deserializeStatusAndNotes(data as ShopeeOrder);
        }
      } catch {}
    }
  }
  return null;
}

export async function dbGetMapsReviewById(id: string): Promise<MapsReview | null> {
  const localList = getLocalMapsReviews();
  const cached = localList.find(r => r.id === id);
  if (cached) return normalizeMapsReview(cached);

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    for (const tbl of ['maps_orders', 'maps_order', 'maps_reviews']) {
      try {
        const { data, error } = await supabase.from(tbl).select('*').eq('id', id).single();
        if (!error && data) {
          return normalizeMapsReview(data);
        }
      } catch {}
    }
  }
  return null;
}

// 5.5. REPORT MAPS (SUPABASE TABLE: 'report_maps')
export function normalizeReportMap(item: any): ReportMap {
  if (!item) return item;
  return {
    id: String(item.id || ''),
    maps_link: String(item.maps_link || item.target_link || ''),
    client_name: String(item.client_name || ''),
    store_name: item.store_name ? String(item.store_name) : '',
    service_type: String(item.service_type || item.review_type || 'G_MAPS'),
    slot: Number(item.slot || item.target_count || 1),
    reason: String(item.reason || item.notes || ''),
    notes: item.notes ? String(item.notes) : '',
    proof_link: item.proof_link ? String(item.proof_link) : '',
    status: String(item.status || 'READY'),
    payment_status: String(item.payment_status || 'UNPAID'),
    created_by: item.created_by ? String(item.created_by) : '',
    created_at: item.created_at || new Date().toISOString(),
    updated_at: item.updated_at || item.created_at || new Date().toISOString()
  };
}

export function getClientDeletedReportMaps(): string[] {
  try {
    const data = localStorage.getItem('gmsolution_blacklist_report_maps');
    return data ? JSON.parse(data).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function blacklistClientReportMap(id: string) {
  if (!id || typeof id !== 'string' || !id.trim()) return;
  const cleanId = id.trim();
  try {
    const list = getClientDeletedReportMaps().filter(Boolean);
    if (!list.includes(cleanId)) {
      list.push(cleanId);
      localStorage.setItem('gmsolution_blacklist_report_maps', JSON.stringify(list));
    }
  } catch (err) {
    console.warn('Failed to save report map blacklist to localStorage:', err);
  }
}

export function getLocalReportMaps(): ReportMap[] {
  try {
    const stored = localStorage.getItem('gmsolution_local_report_maps');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return parsed.map(normalizeReportMap);
      }
    }
  } catch (e) {
    console.error('Error reading local report_maps:', e);
  }
  return [];
}

export function updateLocalStorageReportMap(item: ReportMap) {
  try {
    const normalized = normalizeReportMap(item);
    const list = getLocalReportMaps();
    const index = list.findIndex(r => r.id === normalized.id);
    if (index !== -1) {
      list[index] = normalized;
    } else {
      list.push(normalized);
    }
    localStorage.setItem('gmsolution_local_report_maps', JSON.stringify(list));
  } catch (e) {
    console.error('Error updating local report_maps:', e);
  }
}

export function deleteLocalStorageReportMap(id: string) {
  if (!id || typeof id !== 'string' || !id.trim()) return;
  const cleanId = id.trim();
  try {
    const list = getLocalReportMaps();
    const filtered = list.filter(r => r.id !== cleanId);
    localStorage.setItem('gmsolution_local_report_maps', JSON.stringify(filtered));
  } catch (e) {
    console.error(e);
  }
}

export async function dbGetReportMaps(limit: number = 50000, forceRefresh: boolean = false): Promise<ReportMap[]> {
  const deletedMaps = getClientDeletedReportMaps();
  let list: ReportMap[] = [];

  const cols = 'id, maps_link, client_name, store_name, service_type, slot, reason, notes, proof_link, status, payment_status, created_by, created_at, updated_at';

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    list = await fetchSupabaseTableWithFallback<ReportMap>('report_maps', 'report_maps', 'created_at', false, forceRefresh, limit, cols);
  }

  if (list.length === 0) {
    const rawList = await safeFetch<ReportMap[]>(
      '/api/report_maps',
      undefined,
      'gmsolution_local_report_maps',
      () => []
    );
    if (Array.isArray(rawList)) {
      list = rawList.map(normalizeReportMap);
    }
  }

  const filtered = list.filter(o => o.created_by !== '__DELETED__' && !deletedMaps.includes(o.id));
  const finalNormalized = filtered.map(normalizeReportMap);

  try {
    localStorage.setItem('gmsolution_local_report_maps', JSON.stringify(finalNormalized));
  } catch {}

  return finalNormalized;
}

export async function dbCreateReportMap(data: Partial<ReportMap>): Promise<ReportMap> {
  const repId = data.id || ('rep-' + Date.now().toString().slice(-6));

  console.log('⚡ [DEBUG SUPABASE dbCreateReportMap] CALLED');
  console.log('[DEBUG SUPABASE dbCreateReportMap] Input data.created_by:', data.created_by);

  let creator = data.created_by?.trim() ? getSlotIndicatorName(data.created_by.trim()) : '';
  const verified = await resolveActiveInputerIdentity();
  if (verified) {
    creator = verified;
  } else if (!creator) {
    creator = 'owner';
  }

  console.log('[DEBUG SUPABASE dbCreateReportMap] Resolved final creator:', creator);

  const completeReport: ReportMap = {
    id: repId,
    maps_link: data.maps_link || '',
    client_name: data.client_name || '',
    store_name: data.store_name || '',
    service_type: data.service_type || 'G_MAPS',
    slot: Number(data.slot) || 1,
    reason: data.reason || data.notes || '',
    notes: data.notes || data.reason || '',
    proof_link: data.proof_link || '',
    status: data.status || 'READY',
    payment_status: data.payment_status || 'UNPAID',
    created_by: creator,
    created_at: data.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  console.log('[DEBUG SUPABASE dbCreateReportMap] Submitting to Supabase with payload created_by =', completeReport.created_by);

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    try {
      const { data: resData, error } = await supabase
        .from('report_maps')
        .insert([completeReport])
        .select()
        .single();
      if (!error && resData) {
        clearSupabaseCache('report_maps');
        const result = normalizeReportMap(resData);
        updateLocalStorageReportMap(result);
        return result;
      } else if (error) {
        console.warn('Supabase insert report_maps error:', error);
      }
    } catch (err) {
      console.warn('Supabase insert report_maps caught error:', err);
      if (isSupabaseQuotaError(err)) supabaseFailed = true;
    }
  }

  try {
    const response = await fetch('/api/report_maps', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(completeReport)
    });
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const resData = await response.json();
        const result = normalizeReportMap(resData);
        updateLocalStorageReportMap(result);
        return result;
      }
    }
  } catch (err) {
    console.warn('Failed to create report map via API, saving to LocalStorage:', err);
  }

  const localResult = normalizeReportMap(completeReport);
  updateLocalStorageReportMap(localResult);
  return localResult;
}

export async function dbUpdateReportMap(id: string, updateData: Partial<ReportMap>): Promise<ReportMap> {
  clearSupabaseCache('report_maps');
  const finalData: any = { ...updateData, updated_at: new Date().toISOString() };

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    try {
      const { data, error } = await supabase
        .from('report_maps')
        .update(finalData)
        .eq('id', id)
        .select()
        .single();
      if (!error && data) {
        clearSupabaseCache('report_maps');
        const result = normalizeReportMap(data);
        updateLocalStorageReportMap(result);
        return result;
      }
    } catch (err) {
      if (isSupabaseQuotaError(err)) supabaseFailed = true;
    }
  }

  try {
    const response = await fetch(`/api/report_maps/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(finalData)
    });
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const data = await response.json();
        const result = normalizeReportMap(data);
        updateLocalStorageReportMap(result);
        return result;
      }
    }
  } catch (err) {
    console.warn('Failed to update report map via API, falling back to LocalStorage:', err);
  }

  const list = getLocalReportMaps();
  const current = list.find(r => r.id === id);
  const merged = normalizeReportMap({ ...(current || {}), ...finalData, id });
  updateLocalStorageReportMap(merged);
  return merged;
}

export async function dbDeleteReportMap(id: string): Promise<boolean> {
  if (!id || typeof id !== 'string' || !id.trim()) {
    console.warn('dbDeleteReportMap called with invalid ID:', id);
    return false;
  }
  const cleanId = id.trim();
  clearSupabaseCache('report_maps');
  blacklistClientReportMap(cleanId);

  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    try {
      await supabase
        .from('report_maps')
        .update({ created_by: '__DELETED__' })
        .eq('id', cleanId);

      await supabase
        .from('report_maps')
        .delete()
        .eq('id', cleanId);
    } catch {}
  }

  deleteLocalStorageReportMap(cleanId);

  try {
    await fetch(`/api/report_maps/${cleanId}`, {
      method: 'DELETE',
      headers: { ...getAuthHeaders() }
    });
  } catch (err) {
    console.warn('Failed to delete report map via API:', err);
  }

  return true;
}

// 6. STORAGE UPLOAD FOR PRODUCT IMAGES (Connected to reonysrsoaepzykwwfzw bucket 'katalog-image' per product folder)
export async function dbUploadProductImage(file: File, productId?: string, productName?: string): Promise<string> {
  const rawExt = (file.name.split('.').pop() || 'jpeg').toLowerCase().replace(/[^a-z0-9]/g, '');
  const fileExt = rawExt || 'jpeg';
  const rawSlug = (productId || productName || 'general')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'general';

  const timestamp = Date.now();
  const versionedPath = `products/${rawSlug}/${timestamp}.${fileExt}`;
  const coverPath = `products/${rawSlug}/cover.${fileExt}`;

  // 1. Primary upload to dedicated Catalog Supabase (reonysrsoaepzykwwfzw -> bucket 'katalog-image')
  if (catalogSupabase) {
    try {
      const { data, error } = await catalogSupabase.storage
        .from(CATALOG_BUCKET_NAME)
        .upload(versionedPath, file, {
          cacheControl: '3600',
          contentType: file.type || `image/${fileExt === 'jpg' ? 'jpeg' : fileExt}`,
          upsert: true
        });

      if (!error && data) {
        // Also keep products/<productId>/cover.<ext> updated in parallel for clean per-product reference
        catalogSupabase.storage
          .from(CATALOG_BUCKET_NAME)
          .upload(coverPath, file, {
            cacheControl: '3600',
            contentType: file.type || `image/${fileExt === 'jpg' ? 'jpeg' : fileExt}`,
            upsert: true
          })
          .catch(() => {});

        const { data: { publicUrl } } = catalogSupabase.storage
          .from(CATALOG_BUCKET_NAME)
          .getPublicUrl(versionedPath);

        return publicUrl;
      } else if (error) {
        console.warn(`Upload to catalogSupabase (${CATALOG_BUCKET_NAME}/${versionedPath}) failed:`, error);
      }
    } catch (err) {
      console.warn('Exception uploading to catalogSupabase:', err);
    }
  }

  // 2. Secondary fallback to main supabase client if configured
  if (isSupabaseConfigured && supabase && !supabaseFailed) {
    try {
      const { data, error } = await supabase.storage
        .from(CATALOG_BUCKET_NAME)
        .upload(versionedPath, file, {
          cacheControl: '3600',
          upsert: true
        });
      if (!error && data) {
        const { data: { publicUrl } } = supabase.storage
          .from(CATALOG_BUCKET_NAME)
          .getPublicUrl(versionedPath);
        return publicUrl;
      }
    } catch {}
  }

  // 3. Fallback for offline/local mode: convert to compressed base64 Data URL
  try {
    return await compressAndResizeImage(file);
  } catch (err) {
    console.warn('Image compression failed, falling back to original base64:', err);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        resolve(reader.result as string);
      };
      reader.onerror = () => {
        reject(new Error('Failed to convert file to base64'));
      };
      reader.readAsDataURL(file);
    });
  }
}
