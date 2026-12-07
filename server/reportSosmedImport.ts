import crypto from 'crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { ShopeeOrder } from '../src/types';

export type SpreadsheetTabPreference =
  | 'auto'
  | 'KELOLADATA'
  | 'shopee_orders'
  | 'REPORT ALL SOSMED'
  | 'JASA SPAM WHATSAPP'
  | 'BOT_BOTH';
export type ImportSourceType = 'sheet_url' | 'csv' | 'paste';
export type PaymentStatusCanonical = 'PAID' | 'UNPAID' | 'PENDING' | 'PARTIAL' | 'FAILED' | 'UNKNOWN';
export type AuditStatus =
  | 'MATCHED'
  | 'ALREADY_IMPORTED'
  | 'DOUBTFUL_CANDIDATE'
  | 'HISTORICAL_CANDIDATE'
  | 'NEEDS_CHECK'
  | 'UNMATCHED_NEW';

export interface CandidateMatchInfo {
  supabaseId: string;
  wibDate: string | null;
  storeName: string;
  buyerName: string;
  targetLink: string;
  quantity: number;
  serviceType: string;
  orderType: string;
  workOrder: string;
  paymentStatus: string | null;
  score: number;
  reason: string;
  isSameWibDate: boolean;
  isNearWibDate: boolean;
}

export interface PreviewImportRow {
  rowKey: string;
  rowNumber: number;
  sourceTab: string;
  sourceKey: string;
  sheetOrderNo: string;
  orderNoIssue: 'NONE' | 'MISSING_ORDER_NO' | 'AMBIGUOUS_ORDER_NO' | 'DUPLICATE_IN_BATCH';
  uniqueRef: string;
  deterministicId: string;
  wibDate: string | null;
  createdAtIso: string;
  isDateExplicit: boolean;
  targetLink: string;
  normalizedLink: string;
  quantity: number;
  storeName: string;
  buyerName: string;
  clientDisplay: string;
  serviceType: string;
  orderType: 'REPORT_ALL_SOSMED' | 'SPAM_WA';
  rawPaymentStatus: string;
  paymentStatus: PaymentStatusCanonical;
  workStatus: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE';
  workerId: string;
  createdBy: string;
  notes: string;
  auditStatus: AuditStatus;
  auditReason: string;
  issues: string[];
  candidates: CandidateMatchInfo[];
  matchedSupabaseId: string | null;
  matchedPaymentStatus: string | null;
  canImport: boolean;
  requiresOverride: boolean;
  defaultSelected: boolean;
}

export interface AuditSummary {
  totalParsedRows: number;
  sosmedRowsCount: number;
  filteredOutCount: number;
  matchedCount: number;
  alreadyImportedCount: number;
  doubtfulCount: number;
  historicalCount: number;
  needsCheckCount: number;
  unmatchedNewCount: number;
  existingSosmedOnTargetDate: number | null;
  sourceTabsRead: string[];
}

export interface PreviewResult {
  success: boolean;
  sourceKey: string;
  sourceLabel: string;
  hasSecretKey: boolean;
  secretKeyWarning?: string;
  summary: AuditSummary;
  rows: PreviewImportRow[];
}

export interface ConfirmItemResult {
  rowKey: string;
  sheetOrderNo: string;
  uniqueRef: string;
  outcome:
    | 'IMPORTED'
    | 'SKIPPED_ALREADY_EXISTS'
    | 'SKIPPED_MATCHED'
    | 'BLOCKED_NEEDS_CHECK'
    | 'BLOCKED_REQUIRES_OVERRIDE'
    | 'FAILED_SHOPEE_INSERT'
    | 'FAILED_PAYMENT_STATUS';
  supabaseId?: string;
  paymentStatus?: string;
  rollbackSucceeded?: boolean;
  message: string;
}

export interface ConfirmResult {
  success: boolean;
  importedCount: number;
  skippedCount: number;
  blockedCount: number;
  failedCount: number;
  results: ConfirmItemResult[];
  error?: string;
}

export interface ExistingOrderRecord extends ShopeeOrder {
  payment_status?: string | null;
}

export interface ImportStorageAdapter {
  hasSecretKey(): boolean;
  fetchExistingOrders(minWibDate?: string, maxWibDate?: string): Promise<ExistingOrderRecord[]>;
  fetchExistingOrder?(id: string): Promise<ExistingOrderRecord | null>;
  fetchPaymentStatuses(orderIds: string[]): Promise<Record<string, string>>;
  insertShopeeOrder(order: Record<string, any>): Promise<{ error: string | null; duplicate?: boolean }>;
  deleteShopeeOrder(id: string): Promise<{ error: string | null }>;
  writePaymentStatus(payload: {
    orderId: string;
    paymentStatus: string;
    rawPaymentStatus: string;
    sourceRef: string;
    sheetOrderNo: string;
    updatedBy: string;
  }): Promise<{ error: string | null }>;
  updateShopeeOrderWorker?(
    id: string,
    updates: { worker_id?: string; work_order?: string; status?: string },
    previous?: Pick<ExistingOrderRecord, 'worker_id' | 'work_order' | 'created_by'>
  ): Promise<{ error: string | null }>;
  insertBotShopeeOrder?(order: Record<string, any>): Promise<{ error: string | null; duplicate?: boolean }>;
}

const DEFAULT_SUPABASE_URL = 'https://bqzeriisoekksdkceciy.supabase.co';
const TRACKING_QUERY_PARAMS = new Set([
  'fbclid',
  'igshid',
  'igsh',
  'si',
  'ref',
  'ref_src',
  'ref_url',
  's',
  't',
  'evlk',
  'gwpx',
  'hvrq',
  'avpt',
  'fqnt',
  'jplx',
  'dmpr',
  'lqvp',
  'cnvx',
  '_r',
  '_t',
  'feature',
  'share_id',
  'rdid',
  'mibextid',
  'sender_device',
  'sender_web_id',
  'is_from_webapp',
  'is_copy_url',
  'app',
  'locale',
]);

const MONTH_MAP: Record<string, number> = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2, peb: 2,
  mar: 3, maret: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  agu: 8, agt: 8, agustus: 8, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10,
  nov: 11, nop: 11, november: 11, nopember: 11,
  des: 12, desember: 12, dec: 12, december: 12,
};

export function getServerSupabaseConfig(): {
  url: string;
  secretKey: string | null;
  anonKey: string;
} {
  const rawUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL).trim();
  const url = rawUrl.includes('deimhhnkpucajdsgoafd') ? DEFAULT_SUPABASE_URL : rawUrl;
  const secretCandidate = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const secretKey = isValidSecretKey(secretCandidate) ? secretCandidate : null;
  const anonKey = (
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJxemVyaWlzb2Vra3Nka2NlY2l5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwNzA0MTksImV4cCI6MjEwNTY0NjQxOX0.B697OaqSHOgp5Lrrme9HoZC2TmKLnonhVgW0uPjTWmg'
  ).trim();
  return { url, secretKey, anonKey };
}

function isValidSecretKey(key: string): boolean {
  if (!key || /\s/.test(key)) return false;
  if (key.startsWith('sb_secret_') && key.length > 20) return true;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8'));
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
}

export function createSupabaseImportAdapter(): ImportStorageAdapter {
  const { url, secretKey, anonKey } = getServerSupabaseConfig();
  const adminClient: SupabaseClient | null = secretKey
    ? createClient(url, secretKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
    : null;
  const readClient: SupabaseClient = adminClient || createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const orderColumns = 'id,order_type,store_name,buyer_name,service_type,quantity,target_link,notes,formatted_text,worker_id,work_order,status,created_by,created_at';

  return {
    hasSecretKey: () => Boolean(adminClient),

    async fetchExistingOrder(id) {
      const { data, error } = await readClient.from('shopee_orders').select(orderColumns).eq('id', id).maybeSingle();
      if (error) throw new Error('Gagal membaca pesanan dari Supabase: ' + error.message);
      return data as ExistingOrderRecord | null;
    },

    async fetchExistingOrders(minWibDate?: string, maxWibDate?: string): Promise<ExistingOrderRecord[]> {
      const allRows: ExistingOrderRecord[] = [];
      const pageSize = 1000;
      for (let from = 0; from < 50000; from += pageSize) {
        let query = readClient
          .from('shopee_orders')
          .select(orderColumns)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, from + pageSize - 1);
        if (minWibDate && /^\d{4}-\d{2}-\d{2}$/.test(minWibDate)) {
          query = query.gte('created_at', minWibDate + 'T00:00:00+07:00');
        }
        if (maxWibDate && /^\d{4}-\d{2}-\d{2}$/.test(maxWibDate)) {
          query = query.lte('created_at', maxWibDate + 'T23:59:59.999999+07:00');
        }
        const { data, error } = await query;
        if (error) {
          throw new Error(`Gagal membaca tabel shopee_orders dari Supabase: ${error.message}`);
        }
        if (!data || data.length === 0) break;
        allRows.push(...(data as ExistingOrderRecord[]));
        if (data.length < pageSize) break;
      }
      return allRows;
    },

    async fetchPaymentStatuses(orderIds: string[]): Promise<Record<string, string>> {
      const result: Record<string, string> = {};
      if (!adminClient || orderIds.length === 0) return result;
      try {
        const chunkSize = 200;
        for (let i = 0; i < orderIds.length; i += chunkSize) {
          const chunk = orderIds.slice(i, i + chunkSize);
          // Probe order_id first, then id if column differs
          let queryRes = await adminClient
            .from('gm_pay_order_status')
            .select('*')
            .in('order_id', chunk);
          if (queryRes.error && isUnknownColumnError(queryRes.error)) {
            queryRes = await adminClient
              .from('gm_pay_order_status')
              .select('*')
              .in('id', chunk);
          }
          if (!queryRes.error && Array.isArray(queryRes.data)) {
            for (const row of queryRes.data as Record<string, any>[]) {
              const key = String(row.order_id ?? row.id ?? '').trim();
              const val = String(
                row.payment_status ?? row.status_bayar ?? row.status ?? row.pay_status ?? ''
              ).trim();
              if (key && val) {
                result[key] = val;
              }
            }
          }
        }
      } catch {
        // Non-fatal on preview read
      }
      return result;
    },

    async insertShopeeOrder(order: Record<string, any>): Promise<{ error: string | null; duplicate?: boolean }> {
      if (!adminClient) {
        return { error: 'SUPABASE_SECRET_KEY atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server.' };
      }
      const { error } = await adminClient.from('shopee_orders').insert(order);
      if (error) {
        const msg = `${error.code || ''} ${error.message || ''}`;
        const duplicate = error.code === '23505' || msg.toLowerCase().includes('duplicate');
        return { error: error.message || 'Gagal menyimpan order ke shopee_orders', duplicate };
      }
      return { error: null };
    },

    async deleteShopeeOrder(id: string): Promise<{ error: string | null }> {
      if (!adminClient) return { error: 'Server secret key tidak tersedia untuk rollback.' };
      const { error } = await adminClient.from('shopee_orders').delete().eq('id', id);
      return { error: error ? error.message : null };
    },

    async writePaymentStatus(payload): Promise<{ error: string | null }> {
      if (!adminClient) {
        return { error: 'SUPABASE_SECRET_KEY atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server.' };
      }

      // 1. Check if schema can be inspected from an existing row
      let knownCols: Set<string> | null = null;
      const probe = await adminClient.from('gm_pay_order_status').select('*').limit(1);
      if (probe.error && !isUnknownColumnError(probe.error)) {
        // Permission denied / table missing / RLS error — fail fast!
        return { error: `Gagal mengakses tabel gm_pay_order_status: ${probe.error.message}` };
      }
      if (!probe.error && Array.isArray(probe.data) && probe.data.length > 0) {
        knownCols = new Set(Object.keys(probe.data[0]));
      }

      const idCandidates = knownCols
        ? (knownCols.has('order_id') ? ['order_id'] : knownCols.has('id') ? ['id'] : ['order_id', 'id'])
        : ['order_id', 'id'];

      const statusCandidates = knownCols
        ? ['payment_status', 'status_bayar', 'status', 'pay_status'].filter((c) => knownCols!.has(c))
        : ['payment_status', 'status', 'status_bayar'];

      const statusColsToTry = statusCandidates.length > 0 ? statusCandidates : ['payment_status', 'status', 'status_bayar'];

      let lastErr = '';
      for (const idCol of idCandidates) {
        for (const statusCol of statusColsToTry) {
          const rowPayload: Record<string, any> = {
            [idCol]: payload.orderId,
            [statusCol]: payload.paymentStatus,
          };

          if (knownCols) {
            if (knownCols.has('source_ref') || knownCols.has('spreadsheet_source')) {
              if (knownCols.has('source_ref')) rowPayload.source_ref = payload.sourceRef;
              if (knownCols.has('spreadsheet_source')) rowPayload.spreadsheet_source = payload.sourceRef;
            }
            if (knownCols.has('raw_status')) rowPayload.raw_status = payload.rawPaymentStatus;
            if (knownCols.has('updated_by')) rowPayload.updated_by = payload.updatedBy;
            if (knownCols.has('updated_at')) rowPayload.updated_at = new Date().toISOString();
          }

          const { error } = await adminClient
            .from('gm_pay_order_status')
            .upsert(rowPayload, { onConflict: idCol });

          if (!error) {
            return { error: null };
          }
          lastErr = error.message || String(error);
          if (!isUnknownColumnError(error)) {
            return { error: `Gagal menulis status bayar ke gm_pay_order_status: ${lastErr}` };
          }
        }
      }

      return { error: `Skema tabel gm_pay_order_status tidak cocok atau gagal ditulis: ${lastErr || 'unknown error'}` };
    },

    async updateShopeeOrderWorker(id, updates, previous) {
      const writeClient = adminClient || readClient;
      const patch: Record<string, any> = {};
      if (updates.worker_id !== undefined) patch.worker_id = updates.worker_id;
      if (updates.work_order !== undefined) patch.work_order = updates.work_order;
      if (updates.status !== undefined) patch.status = updates.status;
      if (Object.keys(patch).length === 0) return { error: null };
      let request = writeClient.from('shopee_orders').update(patch).eq('id', id);
      if (previous) {
        for (const key of ['worker_id', 'work_order', 'created_by'] as const) {
          request = previous[key] == null ? request.is(key, null) : request.eq(key, previous[key]);
        }
        const { data, error } = await request.select('id');
        return { error: error?.message || (data?.length === 1 ? null : 'Order berubah saat sinkronisasi.') };
      }
      const { error } = await request;
      return { error: error ? error.message : null };
    },

    async insertBotShopeeOrder(order: Record<string, any>): Promise<{ error: string | null; duplicate?: boolean }> {
      const writeClient = adminClient || readClient;
      const { error } = await writeClient.from('shopee_orders').insert(order);
      if (error) {
        const msg = `${error.code || ''} ${error.message || ''}`;
        const duplicate = error.code === '23505' || msg.toLowerCase().includes('duplicate');
        return { error: error.message || 'Gagal menulis pesanan baru dari sheet ke shopee_orders', duplicate };
      }
      return { error: null };
    },
  };
}

function isUnknownColumnError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || msg.includes('column') && msg.includes('does not exist') || msg.includes('could not find');
}

export function isAllowedGoogleSheetUrl(urlStr: string): boolean {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const u = new URL(urlStr.trim());
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'docs.google.com' || host === 'script.google.com' || host === 'script.googleusercontent.com';
  } catch {
    return false;
  }
}

export function extractGoogleSheetId(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  const match =
    trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/) ||
    trimmed.match(/\/d\/([a-zA-Z0-9-_]+)/) ||
    trimmed.match(/[?&](?:id|key)=([a-zA-Z0-9-_]+)/);
  if (match && match[1]) return match[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

export function toWibDateString(input: string | number | Date | null | undefined): string | null {
  if (input === null || input === undefined || input === '') return null;
  let d: Date;
  if (input instanceof Date) {
    d = input;
  } else if (typeof input === 'number' && Number.isFinite(input)) {
    // Handle Excel serial date (around 25569..70000) vs Unix ms
    if (input > 20000 && input < 80000) {
      d = new Date(Math.round((input - 25569) * 86400 * 1000));
    } else {
      d = new Date(input);
    }
  } else {
    const parsed = parseFlexibleWibDate(String(input));
    return parsed.wibDate;
  }
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return y && m && day ? `${y}-${m}-${day}` : null;
}

export function parseFlexibleWibDate(raw: any): {
  wibDate: string | null;
  isoTimestamp: string | null;
  isDateExplicit: boolean;
} {
  if (raw === null || raw === undefined) {
    return { wibDate: null, isoTimestamp: null, isDateExplicit: false };
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const dStr = toWibDateString(raw);
    return dStr
      ? { wibDate: dStr, isoTimestamp: `${dStr}T08:00:00+07:00`, isDateExplicit: true }
      : { wibDate: null, isoTimestamp: null, isDateExplicit: false };
  }

  const s = String(raw).trim();
  if (!s || s === '-' || s.toLowerCase() === 'null') {
    return { wibDate: null, isoTimestamp: null, isDateExplicit: false };
  }

  // 1. GViz Date(YYYY, M_zero_based, D[, h, m, s])
  const gvizMatch = s.match(/^Date\(\s*(\d{4})\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})(?:\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})\s*(?:,\s*(\d{1,2}))?)?\s*\)$/i);
  if (gvizMatch) {
    const year = Number(gvizMatch[1]);
    const month = Number(gvizMatch[2]) + 1;
    const day = Number(gvizMatch[3]);
    const hh = String(Number(gvizMatch[4] || 8)).padStart(2, '0');
    const mm = String(Number(gvizMatch[5] || 0)).padStart(2, '0');
    const ss = String(Number(gvizMatch[6] || 0)).padStart(2, '0');
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const wibDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { wibDate, isoTimestamp: `${wibDate}T${hh}:${mm}:${ss}+07:00`, isDateExplicit: true };
    }
  }

  // 2. Numeric Excel serial string
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (num > 30000 && num < 80000) {
      const dStr = toWibDateString(num);
      if (dStr) {
        return { wibDate: dStr, isoTimestamp: `${dStr}T08:00:00+07:00`, isDateExplicit: true };
      }
    }
  }

  // 3. ISO YYYY-MM-DD[THH:MM:SS...]
  const isoDateOnly = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoDateOnly) {
    const wibDate = `${isoDateOnly[1]}-${isoDateOnly[2].padStart(2, '0')}-${isoDateOnly[3].padStart(2, '0')}`;
    return { wibDate, isoTimestamp: `${wibDate}T08:00:00+07:00`, isDateExplicit: true };
  }

  if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/.test(s)) {
    const parsed = new Date(s.includes('T') ? s : s.replace(' ', 'T') + (s.includes('+') || s.endsWith('Z') ? '' : '+07:00'));
    if (!Number.isNaN(parsed.getTime())) {
      const wibDate = toWibDateString(parsed);
      return { wibDate, isoTimestamp: parsed.toISOString(), isDateExplicit: Boolean(wibDate) };
    }
  }

  const normalizedDateInput = s.replace(
    /^(?:senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu|mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i,
    ''
  );

  // 4. DD/MM/YYYY, DD-MM-YYYY, or DD.MM.YYYY (Indonesian standard day-first)
  const dmyMatch = normalizedDateInput.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})(?:\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?/);
  if (dmyMatch) {
    const first = Number(dmyMatch[1]);
    const second = Number(dmyMatch[2]);
    let year = Number(dmyMatch[3]);
    if (year < 100) year += 2000;

    let day = first;
    let month = second;
    // Handle MM/DD/YYYY only if second > 12 and first <= 12
    if (second > 12 && first <= 12) {
      month = first;
      day = second;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const wibDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const hh = String(Number(dmyMatch[4] || 8)).padStart(2, '0');
      const mm = String(Number(dmyMatch[5] || 0)).padStart(2, '0');
      const ss = String(Number(dmyMatch[6] || 0)).padStart(2, '0');
      return { wibDate, isoTimestamp: `${wibDate}T${hh}:${mm}:${ss}+07:00`, isDateExplicit: true };
    }
  }

  // 5. Text month: e.g. "29 Nov 2026", "2-Des-2026", "29 Nopember 2026 14:20"
  const textMonthMatch = normalizedDateInput
    .replace(/,/g, ' ')
    .match(/^(\d{1,2})[\s\-\/]+([a-zA-Z]+)[\s\-\/]+(\d{2,4})(?:\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?/);
  if (textMonthMatch) {
    const day = Number(textMonthMatch[1]);
    const monthKey = textMonthMatch[2].toLowerCase();
    const month = MONTH_MAP[monthKey];
    let year = Number(textMonthMatch[3]);
    if (year < 100) year += 2000;
    if (month && day >= 1 && day <= 31) {
      const wibDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const hh = String(Number(textMonthMatch[4] || 8)).padStart(2, '0');
      const mm = String(Number(textMonthMatch[5] || 0)).padStart(2, '0');
      const ss = String(Number(textMonthMatch[6] || 0)).padStart(2, '0');
      return { wibDate, isoTimestamp: `${wibDate}T${hh}:${mm}:${ss}+07:00`, isDateExplicit: true };
    }
  }

  // 6. Native fallback
  const fallback = new Date(s);
  if (!Number.isNaN(fallback.getTime())) {
    const wibDate = toWibDateString(fallback);
    if (wibDate) {
      return { wibDate, isoTimestamp: fallback.toISOString(), isDateExplicit: true };
    }
  }

  return { wibDate: null, isoTimestamp: null, isDateExplicit: false };
}

export function diffCalendarDays(dateA: string | null, dateB: string | null): number | null {
  if (!dateA || !dateB) return null;
  const a = Date.parse(`${dateA}T00:00:00Z`);
  const b = Date.parse(`${dateB}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((a - b) / 86400000);
}

export function shiftWibDate(wibDate: string | null | undefined, deltaDays: number): string | undefined {
  if (!wibDate || !/^\d{4}-\d{2}-\d{2}$/.test(wibDate)) return undefined;
  const ms = Date.parse(`${wibDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return undefined;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

export interface NormalizedLinkInfo {
  canonicalUrl: string;
  hostGroup: string;
  resourceKey: string;
  handle: string;
  isValidUrl: boolean;
}

export function normalizeIndonesianPhoneDigits(raw: string): string | null {
  const cleaned = (raw || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .trim()
    .replace(/^[oO](8\d)/, '0$1');

  if (!/^\+?[\d\s\-().]{8,}$/.test(cleaned)) return null;
  const digits = cleaned.replace(/[^\d]/g, '');
  if (digits.length < 8) return null;

  // Canonicalize Indonesian phone numbers: 08xxx / 8xxx / +628xxx -> 628xxx
  if (digits.startsWith('08') && digits.length >= 9 && digits.length <= 15) {
    return `62${digits.slice(1)}`;
  }
  if (digits.startsWith('8') && digits.length >= 8 && digits.length <= 14) {
    return `62${digits}`;
  }
  return digits;
}

export function normalizeTargetLink(raw: string): NormalizedLinkInfo {
  let clean = (raw || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .trim();
  if (!clean || clean === '-' || clean === '#ERROR!') {
    return { canonicalUrl: '', hostGroup: '', resourceKey: '', handle: '', isValidUrl: false };
  }

  // Extract first URL if cell has extra labels/spaces
  const urlInText = clean.match(/https?:\/\/[^\s]+/i);
  if (urlInText) {
    clean = urlInText[0];
  } else if (/^(www\.|instagram\.com|tiktok\.com|vt\.tiktok\.com|vm\.tiktok\.com|facebook\.com|web\.facebook\.com|m\.facebook\.com|fb\.com|youtube\.com|youtu\.be|x\.com|twitter\.com|threads\.net|shopee\.co\.id)/i.test(clean)) {
    clean = `https://${clean}`;
  } else {
    const phoneDigits = normalizeIndonesianPhoneDigits(clean);
    if (phoneDigits) {
      return {
        canonicalUrl: phoneDigits,
        hostGroup: 'phone',
        resourceKey: `phone:${phoneDigits}`,
        handle: phoneDigits,
        isValidUrl: false,
      };
    }
    const fallback = clean.toLowerCase().replace(/\s+/g, '');
    return { canonicalUrl: fallback, hostGroup: 'text', resourceKey: fallback, handle: '', isValidUrl: false };
  }

  try {
    const parsed = new URL(clean);
    let host = parsed.hostname.toLowerCase();
    if (host.startsWith('www.')) host = host.slice(4);
    if (host.startsWith('m.') || host.startsWith('web.') || host.startsWith('mobile.') || host.startsWith('mbasic.') || host.startsWith('l.')) {
      const rest = host.replace(/^(m|web|mobile|mbasic|l)\./, '');
      if (rest.includes('.')) host = rest;
    }

    if (host === 'fb.com') host = 'facebook.com';
    if (host === 'twitter.com') host = 'x.com';

    let hostGroup = host;
    if (host.includes('instagram.com')) hostGroup = 'instagram';
    else if (host.includes('tiktok.com')) hostGroup = 'tiktok';
    else if (host.includes('facebook.com') || host === 'fb.watch') hostGroup = 'facebook';
    else if (host.includes('youtube.com') || host === 'youtu.be') hostGroup = 'youtube';
    else if (host === 'x.com') hostGroup = 'x';
    else if (host.includes('threads.net') || host.includes('threads.com')) hostGroup = 'threads';
    else if (host.includes('shopee.')) hostGroup = 'shopee';

    // Convert youtu.be/ID -> youtube.com/watch?v=ID
    let pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    const keptParams = new URLSearchParams();
    for (const [k, v] of parsed.searchParams.entries()) {
      const kl = k.toLowerCase();
      if (!TRACKING_QUERY_PARAMS.has(kl) && !kl.startsWith('utm_') && v !== '') {
        keptParams.set(kl, v);
      }
    }

    if (host === 'youtu.be' && pathname.length > 1) {
      host = 'youtube.com';
      keptParams.set('v', pathname.slice(1).split('/')[0]);
      pathname = '/watch';
    }

    keptParams.sort();
    const qs = keptParams.toString();
    const canonicalUrl = `https://${host}${pathname}${qs ? `?${qs}` : ''}`.toLowerCase();

    // Extract platform resource identifier & account handle
    let resourceKey = canonicalUrl;
    let handle = '';

    const segments = pathname.split('/').filter(Boolean);
    if (hostGroup === 'instagram') {
      if ((segments[0] === 'p' || segments[0] === 'reel' || segments[0] === 'reels' || segments[0] === 'tv') && segments[1]) {
        resourceKey = `ig:${segments[0] === 'reels' ? 'reel' : segments[0]}:${segments[1].toLowerCase()}`;
      } else if (segments[0] === 'stories' && segments[1]) {
        handle = segments[1].toLowerCase();
        resourceKey = segments[2] ? `ig:story:${handle}:${segments[2]}` : `ig:user:${handle}`;
      } else if (segments[0]) {
        handle = segments[0].replace(/^@/, '').toLowerCase();
        resourceKey = `ig:user:${handle}`;
      }
    } else if (hostGroup === 'tiktok') {
      const videoIdx = segments.indexOf('video');
      if (videoIdx !== -1 && segments[videoIdx + 1]) {
        resourceKey = `tt:video:${segments[videoIdx + 1]}`;
        if (segments[0]?.startsWith('@')) handle = segments[0].toLowerCase();
      } else if (segments[0]?.startsWith('@')) {
        handle = segments[0].toLowerCase();
        resourceKey = `tt:user:${handle}`;
      } else if (host.startsWith('vt.') || host.startsWith('vm.')) {
        resourceKey = `tt:short:${segments[0] || ''}`;
      }
    } else if (hostGroup === 'facebook') {
      const storyFbid = keptParams.get('story_fbid') || keptParams.get('fbid') || keptParams.get('v');
      if (storyFbid) {
        resourceKey = `fb:id:${storyFbid}`;
      } else if ((segments.includes('posts') || segments.includes('videos') || segments.includes('reel')) && segments.length >= 2) {
        const last = segments[segments.length - 1];
        resourceKey = `fb:item:${last.toLowerCase()}`;
        handle = segments[0].toLowerCase();
      } else if (segments[0]) {
        handle = segments[0].toLowerCase();
        resourceKey = `fb:path:${pathname.toLowerCase()}`;
      }
    } else if (hostGroup === 'youtube') {
      const vid = keptParams.get('v');
      if (vid) {
        resourceKey = `yt:video:${vid}`;
      } else if (segments[0] === 'shorts' && segments[1]) {
        resourceKey = `yt:video:${segments[1]}`;
      } else if (segments[0]?.startsWith('@')) {
        handle = segments[0].toLowerCase();
        resourceKey = `yt:user:${handle}`;
      }
    } else if (hostGroup === 'x') {
      const statusIdx = segments.indexOf('status');
      if (statusIdx !== -1 && segments[statusIdx + 1]) {
        resourceKey = `x:status:${segments[statusIdx + 1]}`;
        handle = (segments[0] || '').toLowerCase();
      } else if (segments[0]) {
        handle = segments[0].toLowerCase();
        resourceKey = `x:user:${handle}`;
      }
    } else if (hostGroup === 'threads') {
      const postIdx = segments.indexOf('post');
      if (postIdx !== -1 && segments[postIdx + 1]) {
        resourceKey = `th:post:${segments[postIdx + 1].toLowerCase()}`;
      }
      if (segments[0]?.startsWith('@')) handle = segments[0].toLowerCase();
    }

    return {
      canonicalUrl,
      hostGroup,
      resourceKey,
      handle,
      isValidUrl: true,
    };
  } catch {
    const fallback = clean.toLowerCase().replace(/\s+/g, '');
    return { canonicalUrl: fallback, hostGroup: 'text', resourceKey: fallback, handle: '', isValidUrl: false };
  }
}

export function normalizePaymentStatus(raw: string | null | undefined): PaymentStatusCanonical {
  const s = (raw || '').trim().toUpperCase();
  if (!s || s === '-' || s === 'N/A') return 'UNKNOWN';
  if (
    s === 'PAID' ||
    s === 'LUNAS' ||
    s === 'SUDAH BAYAR' ||
    s === 'TERBAYAR' ||
    s === 'SETTLED' ||
    s === 'DONE' ||
    s === 'TF' ||
    s === 'TRANSFER' ||
    s === 'QRIS' ||
    s === 'OK' ||
    s === '1'
  ) {
    return 'PAID';
  }
  if (
    s === 'UNPAID' ||
    s === 'BELUM BAYAR' ||
    s === 'BELUM' ||
    s === 'BELUM LUNAS' ||
    s === 'HUTANG' ||
    s === 'PIUTANG' ||
    s === 'TAGIHAN' ||
    s === '0'
  ) {
    return 'UNPAID';
  }
  if (s === 'DP' || s.includes('PARTIAL') || s.includes('SEBAGIAN')) {
    return 'PARTIAL';
  }
  if (s === 'PENDING' || s === 'MENUNGGU' || s === 'PROSES') {
    return 'PENDING';
  }
  if (s === 'FAILED' || s === 'BATAL' || s === 'CANCEL' || s === 'EXPIRED' || s === 'GAGAL') {
    return 'FAILED';
  }
  if (s.includes('LUNAS') || s.includes('SUDAH') || s.includes('PAID')) return 'PAID';
  if (s.includes('BELUM') || s.includes('UNPAID')) return 'UNPAID';
  return 'UNKNOWN';
}

export function normalizeWorkStatus(raw: string | null | undefined): 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE' {
  const s = (raw || '').trim().toUpperCase();
  if (!s) return 'DONE';
  if (s.includes('PENDING')) return 'PENDING';
  if (s.includes('REKAP')) return 'SUDAH DIREKAP';
  if (s.includes('READY')) return 'READY';
  if (s.includes('PROGRESS') || s.includes('PROGRES')) return 'PROGRESS';
  if (s.includes('DONE') || s.includes('SELESAI')) return 'DONE';
  return 'DONE';
}

export function parseOrderNumberValidation(raw: string): {
  valid: boolean;
  issue: 'NONE' | 'MISSING_ORDER_NO' | 'AMBIGUOUS_ORDER_NO';
  normalized: string;
} {
  const clean = (raw || '').trim();
  if (!clean || clean === '-' || /^n\/?a$/i.test(clean) || /^null$/i.test(clean) || /^none$/i.test(clean) || /^\?+$/.test(clean)) {
    return { valid: false, issue: 'MISSING_ORDER_NO', normalized: '' };
  }

  // Flag multi-order delimiters or uncertain markers like "3887/3888", "3887, 3888", "3887 & 3888", "3887 + 3888", "3887?"
  if (
    /[\/,&+;|?]/.test(clean) ||
    /\b(dan|and|atau|or|dobel|double|ganda|cek)\b/i.test(clean) ||
    /^\d+\s+\d+$/.test(clean)
  ) {
    return { valid: false, issue: 'AMBIGUOUS_ORDER_NO', normalized: clean.toUpperCase() };
  }

  return { valid: true, issue: 'NONE', normalized: clean.toUpperCase() };
}

export function normalizeSourceKey(sourceType: ImportSourceType, sourceRef: string, tabName: string): string {
  if (sourceType === 'sheet_url') {
    const sheetId = extractGoogleSheetId(sourceRef);
    const cleanTab = (tabName || 'default').trim().toUpperCase();
    return sheetId ? `gsheet:${sheetId}:${cleanTab}` : `gsheet_url:${sourceRef.trim().toLowerCase()}:${cleanTab}`;
  }
  const cleanName = (sourceRef || 'manual-csv')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${sourceType}:${cleanName || 'manual-csv'}:${(tabName || 'csv').toUpperCase()}`;
}

export function buildDeterministicOrderId(sourceKey: string, normalizedOrderNo: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${sourceKey}::${normalizedOrderNo}`)
    .digest('hex')
    .slice(0, 12);
  return `shp-imp-${hash}`;
}

export function parseDelimitedText(text: string): { headers: string[]; rows: Array<{ rowNumber: number; cells: string[] }> } {
  const rawLines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const nonEmptyLines: Array<{ lineNum: number; line: string }> = [];
  rawLines.forEach((line, idx) => {
    if (line.trim().length > 0) {
      nonEmptyLines.push({ lineNum: idx + 1, line });
    }
  });
  if (nonEmptyLines.length === 0) return { headers: [], rows: [] };

  const sample = nonEmptyLines[0].line;
  const tabCount = (sample.match(/\t/g) || []).length;
  const commaCount = (sample.match(/,/g) || []).length;
  const semiCount = (sample.match(/;/g) || []).length;
  const delimiter = tabCount >= commaCount && tabCount >= semiCount && tabCount > 0
    ? '\t'
    : (semiCount > commaCount ? ';' : ',');

  const splitLine = (line: string): string[] => {
    if (delimiter === '\t') {
      return line.split('\t').map((c) => c.trim());
    }
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  };

  // Detect if line 0 is header
  const firstCells = splitLine(nonEmptyLines[0].line);
  const firstLower = firstCells.map((c) => c.toLowerCase());
  const looksLikeHeader = firstLower.some((c) =>
    c.includes('no order') ||
    c.includes('nomor order') ||
    c.includes('nama toko') ||
    c.includes('toko') ||
    c.includes('store') ||
    c.includes('nama klien') ||
    c.includes('klien') ||
    c.includes('pembeli') ||
    c.includes('link target') ||
    c.includes('target link') ||
    c.includes('target_link') ||
    c.includes('status bayar') ||
    c.includes('row_id') ||
    c.includes('order_type')
  );

  if (looksLikeHeader) {
    return {
      headers: firstCells,
      rows: nonEmptyLines.slice(1).map((r) => ({
        rowNumber: r.lineNum,
        cells: splitLine(r.line),
      })),
    };
  }

  // Legacy headerless format (from original CsvImportModal fallback: 0:tanggal, 1:noOrder, 2:storeName, 3:buyerName, 4:targetLink, 5:serviceType, 6:quantity, 7:worker, 8:admin, 9:paymentStatus)
  return {
    headers: ['Tanggal', 'No Order', 'Nama Toko', 'Nama Klien', 'LINK Target', 'SPAM', 'Order', 'Worker', 'Admin', 'Status Bayar'],
    rows: nonEmptyLines.map((r) => ({
      rowNumber: r.lineNum,
      cells: splitLine(r.line),
    })),
  };
}

interface ColumnMapping {
  rowNumIdx: number;
  dateIdx: number;
  noOrderIdx: number;
  storeIdx: number;
  buyerIdx: number;
  linkIdx: number;
  serviceIdx: number;
  qtyIdx: number;
  workerIdx: number;
  adminIdx: number;
  paymentIdx: number;
  workStatusIdx: number;
  notesIdx: number;
  orderTypeIdx: number;
  idIdx: number;
  hasExplicitDateCol: boolean;
  hasExplicitOrderNoCol: boolean;
}

export function detectColumns(headers: string[]): ColumnMapping {
  const norm = headers.map((h) => h.trim().toLowerCase().replace(/[\s_]+/g, ' '));

  const findCol = (exactAliases: string[], partialAliases: string[], excludeAliases: string[] = []): number => {
    for (const exact of exactAliases) {
      const idx = norm.findIndex((h) => h === exact);
      if (idx !== -1) return idx;
    }
    for (const part of partialAliases) {
      const idx = norm.findIndex((h) => h.includes(part) && !excludeAliases.some((ex) => h.includes(ex)));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const rowNumIdx = findCol(['baris', 'no baris', 'row', 'row_number', 'row number'], ['baris']);
  const idIdx = findCol(['id', 'row id', 'supabase id'], ['row_id']);
  const dateIdx = findCol(['tanggal wib', 'tanggal', 'tgl', 'date', 'created at', 'created_at', 'waktu'], ['tanggal', 'date', 'tgl']);
  const noOrderIdx = findCol(
    ['no order', 'no. order', 'nomor order', 'order no', 'no_order', 'work order', 'work_order', 'wo', 'id order', 'no'],
    ['no order', 'nomor order', 'work order', 'order no'],
    ['order_type']
  );
  const storeIdx = findCol(['nama toko', 'toko', 'store name', 'store_name', 'store', 'nama st', 'st'], ['toko', 'store']);
  const buyerIdx = findCol(['nama klien', 'klien', 'client', 'client name', 'pembeli', 'nama pembeli', 'buyer name', 'buyer', 'cust', 'nama cust'], ['klien', 'client', 'pembeli', 'buyer', 'cust']);
  const linkIdx = findCol(
    ['link target', 'target link', 'target_link', 'no target', 'nomor target', 'nomer target', 'no. target', 'target wa', 'link', 'target', 'url'],
    ['link', 'target'],
    ['link bukti', 'bukti', 'proof']
  );
  const serviceIdx = findCol(['jenis jasa', 'tipe jasa', 'service type', 'service_type', 'service', 'jasa', 'layanan', 'spam'], ['jasa', 'service', 'layanan', 'spam']);
  const qtyIdx = findCol(
    ['jumlah unit', 'jumlah', 'qty', 'quantity', 'slot', 'order'],
    ['qty', 'jumlah', 'quantity', 'unit', 'slot'],
    ['no order', 'nomor order', 'work order', 'order no', 'order type', 'order_type']
  );
  const workerIdx = findCol(['worker', 'worker id', 'pekerja', 'tim'], ['worker', 'pekerja']);
  const adminIdx = findCol(['admin by', 'admin', 'inputer', 'created by', 'creator'], ['admin', 'inputer', 'created_by', 'creator']);
  const paymentIdx = findCol(
    ['status bayar', 'status pembayaran', 'payment status', 'payment_status', 'pembayaran', 'bayar', 'payment', 'lunas'],
    ['bayar', 'payment', 'pembayaran', 'lunas']
  );
  const workStatusIdx = findCol(
    ['status kerja', 'status_kerja', 'work status', 'status', 'progres', 'progress'],
    ['status kerja', 'progres', 'progress'],
    ['bayar', 'payment', 'pembayaran']
  );
  const notesIdx = findCol(['catatan', 'notes', 'keterangan', 'alasan', 'clue'], ['catatan', 'notes', 'keterangan', 'alasan']);
  const orderTypeIdx = findCol(['order type', 'order_type', 'tipe order', 'kategori'], ['order_type', 'tipe order', 'kategori']);

  return {
    rowNumIdx,
    dateIdx,
    noOrderIdx,
    storeIdx,
    buyerIdx,
    linkIdx,
    serviceIdx,
    qtyIdx,
    workerIdx,
    adminIdx,
    paymentIdx,
    workStatusIdx,
    notesIdx,
    orderTypeIdx,
    idIdx,
    hasExplicitDateCol: dateIdx !== -1,
    hasExplicitOrderNoCol: noOrderIdx !== -1,
  };
}

export function isSosmedRow(params: {
  orderTypeRaw: string;
  serviceType: string;
  targetLink: string;
  sourceTab: string;
}): boolean {
  const ot = params.orderTypeRaw.trim().toUpperCase();
  const svc = params.serviceType.trim().toUpperCase();
  const link = params.targetLink.trim().toLowerCase();

  if (ot === 'REPORT_ALL_SOSMED' || svc.includes('SOSMED')) return true;
  if (ot === 'SPAM_WA' || svc === 'SPAM_WA' || svc.includes('SPAM WA')) return false;
  if (
    svc.includes('G_MAPS') ||
    svc.includes('GMAPS') ||
    svc.includes('G MAPS') ||
    svc.includes('GOOGLE MAPS') ||
    svc.includes('TRIPAD') ||
    svc.includes('REVIEW APPS') ||
    svc.includes('ULASAN')
  ) {
    return false;
  }

  // If link explicitly points to Google Maps / Play Store / Tripadvisor and service is not Sosmed Report
  if (
    (link.includes('maps.google.') || link.includes('goo.gl/maps') || link.includes('maps.app.goo.gl') || link.includes('tripadvisor.') || link.includes('play.google.com')) &&
    !svc.includes('REPORT') &&
    !svc.includes('VOTE') &&
    !svc.includes('SOSMED')
  ) {
    return false;
  }

  // Standard Sosmed services in KELOLADATA & legacy Report Sosmed
  if (
    svc.includes('REPORT') ||
    svc.includes('VOTE') ||
    svc.includes('LIKE') ||
    svc.includes('KOMEN') ||
    svc.includes('COMMENT') ||
    svc.includes('FOLLOW') ||
    svc.includes('VIEW') ||
    svc.includes('SHARE') ||
    svc.includes('TIKTOK') ||
    svc.includes('IG') ||
    svc.includes('INSTAGRAM') ||
    svc.includes('FB') ||
    svc.includes('FACEBOOK') ||
    svc.includes('YT') ||
    svc.includes('YOUTUBE') ||
    svc.includes('THREADS') ||
    svc.includes('TWITTER') ||
    svc.includes('SHOPEE')
  ) {
    return true;
  }

  if (
    link.includes('instagram.com') ||
    link.includes('tiktok.com') ||
    link.includes('facebook.com') ||
    link.includes('fb.com') ||
    link.includes('fb.watch') ||
    link.includes('youtube.com') ||
    link.includes('youtu.be') ||
    link.includes('threads.') ||
    link.includes('x.com') ||
    link.includes('twitter.com')
  ) {
    return true;
  }

  // Default: if tab is shopee_orders or generic CSV and not clearly non-Sosmed
  return params.sourceTab.toUpperCase() !== 'KELOLADATA' ? !svc.includes('SPAM') : false;
}

export interface ParsedSheetTabResult {
  tabName: string;
  headers: string[];
  rows: Array<{ rowNumber: number; cells: string[] }>;
}

export async function fetchGoogleSheetTabs(
  sheetUrl: string,
  tabPreference: SpreadsheetTabPreference
): Promise<ParsedSheetTabResult[]> {
  if (!isAllowedGoogleSheetUrl(sheetUrl)) {
    throw new Error('URL Spreadsheet tidak diizinkan. Gunakan link HTTPS dari docs.google.com atau script.google.com.');
  }

  // If Apps Script Web App URL
  if (sheetUrl.includes('script.google.com')) {
    const res = await fetch(sheetUrl, { headers: { 'User-Agent': 'GM-Agency-Importer/2.0' } });
    if (!res.ok) {
      throw new Error(`Gagal menghubungi Apps Script URL (HTTP ${res.status})`);
    }
    const json: any = await res.json();
    const collectedTabs: ParsedSheetTabResult[] = [];
    const tabMap: Array<{ name: string; raw: any }> = [
      { name: 'REPORT ALL SOSMED', raw: json?.report_all_sosmed || json?.['REPORT ALL SOSMED'] },
      { name: 'JASA SPAM WHATSAPP', raw: json?.jasa_spam_whatsapp || json?.['JASA SPAM WHATSAPP'] },
      { name: 'KELOLADATA', raw: json?.keloladata || json?.KELOLADATA },
      { name: 'shopee_orders', raw: json?.shopee_orders || json?.data?.shopee_orders },
    ];
    for (const candidate of tabMap) {
      if (Array.isArray(candidate.raw) && candidate.raw.length > 0) {
        if (tabPreference !== 'auto' && tabPreference !== 'BOT_BOTH' && candidate.name !== tabPreference) continue;
        if (tabPreference === 'BOT_BOTH' && candidate.name !== 'REPORT ALL SOSMED' && candidate.name !== 'JASA SPAM WHATSAPP') continue;
        const headerSet = new Set<string>();
        candidate.raw.forEach((item: any) => Object.keys(item || {}).forEach((k) => headerSet.add(k)));
        const headers = Array.from(headerSet);
        collectedTabs.push({
          tabName: candidate.name,
          headers,
          rows: candidate.raw.map((item: any, idx: number) => ({
            rowNumber: idx + 2,
            cells: headers.map((h) => (item?.[h] === null || item?.[h] === undefined ? '' : String(item[h]))),
          })),
        });
      }
    }
    if (collectedTabs.length === 0 && Array.isArray(json?.data) && json.data.length > 0) {
      const headerSet = new Set<string>();
      json.data.forEach((item: any) => Object.keys(item || {}).forEach((k) => headerSet.add(k)));
      const headers = Array.from(headerSet);
      collectedTabs.push({
        tabName: tabPreference === 'BOT_BOTH' ? 'REPORT ALL SOSMED' : 'shopee_orders',
        headers,
        rows: json.data.map((item: any, idx: number) => ({
          rowNumber: idx + 2,
          cells: headers.map((h) => (item?.[h] === null || item?.[h] === undefined ? '' : String(item[h]))),
        })),
      });
    }
    if (collectedTabs.length === 0) {
      throw new Error('Apps Script tidak mengembalikan baris data Sosmed / Spam WA.');
    }
    return collectedTabs;
  }

  const sheetId = extractGoogleSheetId(sheetUrl);
  if (!sheetId) {
    throw new Error('ID Google Spreadsheet tidak valid.');
  }

  const fetchOneTab = async (tabName: string): Promise<ParsedSheetTabResult | null> => {
    const gvizUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json${tabName ? `&sheet=${encodeURIComponent(tabName)}` : ''}`;
    const res = await fetch(gvizUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GM-Agency-Importer/2.0)' },
    });
    const text = await res.text();
    if (!res.ok || text.includes('<!DOCTYPE') || text.includes('accounts.google.com')) {
      return null;
    }
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end === -1) return null;
    const json = JSON.parse(text.slice(start, end + 1));
    if (json.status === 'error') return null;

    const cols = json.table?.cols || [];
    const gvizRows = json.table?.rows || [];
    if (!Array.isArray(gvizRows) || gvizRows.length === 0) return null;

    const colLabels = cols.map((c: any) => String(c?.label || '').trim());
    const hasColLabels = colLabels.some((l: string) => l.length > 0);

    const extractCell = (cell: any): string => {
      if (!cell) return '';
      if (cell.v === null || cell.v === undefined) return cell.f ? String(cell.f).trim() : '';
      if (typeof cell.v === 'string' && cell.v.startsWith('Date(')) return cell.v;
      if (typeof cell.v === 'object' && cell.f) return String(cell.f).trim();
      return String(cell.v).trim();
    };

    let headers = colLabels;
    let startIdx = 0;
    let headerRowOffset = 1;

    if (!hasColLabels && gvizRows.length > 0) {
      headers = (gvizRows[0].c || []).map((cell: any, idx: number) => extractCell(cell) || `col_${idx}`);
      startIdx = 1;
      headerRowOffset = 2;
    } else {
      headerRowOffset = 2;
    }

    const rows: Array<{ rowNumber: number; cells: string[] }> = [];
    for (let i = startIdx; i < gvizRows.length; i++) {
      const cellsRaw = gvizRows[i]?.c || [];
      const cells = headers.map((_: string, idx: number) => extractCell(cellsRaw[idx]));
      if (cells.some((c: string) => c !== '')) {
        rows.push({
          rowNumber: i - startIdx + headerRowOffset,
          cells,
        });
      }
    }

    return {
      tabName: tabName || 'DEFAULT',
      headers,
      rows,
    };
  };

  const tabsToTry: string[] =
    tabPreference === 'BOT_BOTH'
      ? ['REPORT ALL SOSMED', 'JASA SPAM WHATSAPP']
      : tabPreference === 'REPORT ALL SOSMED'
        ? ['REPORT ALL SOSMED']
        : tabPreference === 'JASA SPAM WHATSAPP'
          ? ['JASA SPAM WHATSAPP']
          : tabPreference === 'KELOLADATA'
            ? ['KELOLADATA']
            : tabPreference === 'shopee_orders'
              ? ['shopee_orders']
              : ['KELOLADATA', 'shopee_orders', 'REPORT ALL SOSMED', 'JASA SPAM WHATSAPP'];

  const collected: ParsedSheetTabResult[] = [];
  const seenSignatures = new Set<string>();
  for (const t of tabsToTry) {
    const result = await fetchOneTab(t);
    if (result && result.rows.length > 0) {
      const headerSig = result.headers.map((h) => h.trim().toLowerCase()).join('|');
      const firstRowSig = (result.rows[0]?.cells || []).join('|');
      const sig = `${headerSig}::${firstRowSig}::${result.rows.length}`;
      // GViz silently returns the first sheet when a requested named tab does not exist.
      // Reject obvious maps_orders tab mismatch and skip duplicate fallback sheets.
      const isMapsTabHeader = headerSig.includes('maps_link') || headerSig.includes('reviewer_accounts');
      if (isMapsTabHeader && (t === 'REPORT ALL SOSMED' || t === 'JASA SPAM WHATSAPP' || t === 'shopee_orders')) {
        continue;
      }
      if (seenSignatures.has(sig)) {
        continue;
      }
      seenSignatures.add(sig);
      collected.push(result);
    }
  }

  // Fallback to default gid sheet when auto mode found neither named tab
  if (collected.length === 0 && (tabPreference === 'auto' || tabPreference === 'BOT_BOTH')) {
    const def = await fetchOneTab('');
    if (def && def.rows.length > 0) collected.push(def);
  }

  if (collected.length === 0) {
    throw new Error(
      'Tidak dapat membaca tab sheet target (REPORT ALL SOSMED / JASA SPAM WHATSAPP / KELOLADATA / shopee_orders). Pastikan Spreadsheet disetel ke "Siapa saja yang memiliki link (Pelihat/Viewer)".'
    );
  }

  return collected;
}

export function buildFormattedShopeeText(row: {
  orderType: 'REPORT_ALL_SOSMED' | 'SPAM_WA';
  storeName: string;
  buyerName: string;
  serviceType: string;
  quantity: number;
  targetLink: string;
  notes: string;
}): string {
  if (row.orderType === 'SPAM_WA') {
    return `Nama St : ${row.storeName || '-'}\nNama Cust : ${row.buyerName || '-'}\nNomer Target :${row.targetLink || '-'}\nSlot : ${row.quantity || 1}\nOrder : ${row.serviceType || '-'}\nFormat Chat : ${row.notes || '-'}`;
  }
  return `Nama St : ${row.storeName || '-'}\nNama Cust : ${row.buyerName || '-'}\nJenis Jasa : ${row.serviceType || '-'}\nSlot : ${row.quantity || 1}\nLink Target : \n${row.targetLink || '-'}\n\nAlasan : ${row.notes || '-'}`;
}

export function normalizeName(s: string | null | undefined): string {
  return (s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function normalizeBuyerBase(s: string | null | undefined): string {
  let cleaned = (s || '').trim();
  while (/\([^)]*\)\s*$/.test(cleaned)) {
    cleaned = cleaned.replace(/\s*\([^)]*\)\s*$/, '').trim();
  }
  return normalizeName(cleaned);
}

export function isBuyerCompatible(a: string | null | undefined, b: string | null | undefined): 'EXACT' | 'BASE' | 'NONE' {
  const normA = normalizeName(a);
  const normB = normalizeName(b);
  if (normA && normA === normB) return 'EXACT';
  const baseA = normalizeBuyerBase(a);
  const baseB = normalizeBuyerBase(b);
  if (!baseA || baseA !== baseB) return 'NONE';
  const numTagA = (a || '').trim().match(/\((\d+)\)\s*$/)?.[1];
  const numTagB = (b || '').trim().match(/\((\d+)\)\s*$/)?.[1];
  if (numTagA && numTagB && numTagA !== numTagB) return 'NONE';
  return 'BASE';
}

export function readSheetQuantity(raw: string | null | undefined): number {
  return String(raw || '')
    .split('+')
    .reduce((sum, part) => sum + (parseInt(part.replace(/[^\d]/g, ''), 10) || 0), 0);
}

export function compareLinks(a: NormalizedLinkInfo, b: NormalizedLinkInfo): 'EXACT' | 'SIMILAR' | 'NONE' {
  if (!a.canonicalUrl || !b.canonicalUrl) return 'NONE';
  if (a.canonicalUrl === b.canonicalUrl) return 'EXACT';
  if (
    a.resourceKey &&
    b.resourceKey &&
    a.resourceKey === b.resourceKey &&
    !a.resourceKey.startsWith('text:')
  ) {
    return 'EXACT';
  }
  if (a.hostGroup && b.hostGroup && a.hostGroup === b.hostGroup && a.hostGroup !== 'text') {
    if (a.handle && b.handle && a.handle === b.handle) {
      return 'SIMILAR';
    }
    const cleanA = a.canonicalUrl.replace(/^https?:\/\//, '');
    const cleanB = b.canonicalUrl.replace(/^https?:\/\//, '');
    if (cleanA.length > 14 && cleanB.length > 14 && (cleanA.includes(cleanB) || cleanB.includes(cleanA))) {
      return 'SIMILAR';
    }
  }
  return 'NONE';
}

export interface PreviewRequestParams {
  sourceType: ImportSourceType;
  sheetUrl?: string;
  tabName?: SpreadsheetTabPreference;
  csvText?: string;
  sourceName?: string;
  defaultDate?: string;
  orderTypeFilter?: 'REPORT_ALL_SOSMED' | 'SPAM_WA' | 'ALL';
  targetWibDate?: string;
  prebuiltTabs?: ParsedSheetTabResult[];
}

export async function generateImportPreview(
  adapter: ImportStorageAdapter,
  params: PreviewRequestParams
): Promise<PreviewResult> {
  const sourceType = params.sourceType || 'csv';
  const tabPref = params.tabName || 'auto';
  const sourceRef = sourceType === 'sheet_url' ? (params.sheetUrl || '').trim() : (params.sourceName || 'manual-csv').trim();

  let tabs: ParsedSheetTabResult[] = params.prebuiltTabs || [];
  if (tabs.length === 0) {
    if (sourceType === 'sheet_url') {
      if (!sourceRef) throw new Error('URL Google Spreadsheet wajib diisi.');
      tabs = await fetchGoogleSheetTabs(sourceRef, tabPref);
    } else {
      const text = (params.csvText || '').trim();
      if (!text) throw new Error('Data CSV/Teks masih kosong.');
      const parsed = parseDelimitedText(text);
      tabs = [{
        tabName: tabPref === 'auto' ? 'CSV' : tabPref,
        headers: parsed.headers,
        rows: parsed.rows,
      }];
    }
  }

  // Fetch existing Supabase orders
  const existingOrders = await adapter.fetchExistingOrders();
  const hasSecretKey = adapter.hasSecretKey();

  // Pre-index existing orders with WIB dates and normalized links
  const indexedExisting = existingOrders.map((ex) => ({
    order: ex,
    wibDate: toWibDateString(ex.created_at),
    linkInfo: normalizeTargetLink(ex.target_link || ''),
    normStore: normalizeName(ex.store_name),
    normBuyer: normalizeName(ex.buyer_name),
    normWorkOrder: (ex.work_order || '').trim().toUpperCase(),
  }));

  // Fetch payment statuses for all existing orders if secret key is available
  const existingPaymentMap = hasSecretKey
    ? await adapter.fetchPaymentStatuses(existingOrders.map((o) => o.id))
    : {};

  // First pass: extract rows and detect duplicate (sourceKey, orderNo) inside batch
  interface ExtractedRow {
    rowNumber: number;
    sourceTab: string;
    sourceKey: string;
    sheetOrderNo: string;
    orderNoValidation: { valid: boolean; issue: 'NONE' | 'MISSING_ORDER_NO' | 'AMBIGUOUS_ORDER_NO'; normalized: string };
    wibDate: string | null;
    isoTimestamp: string;
    isDateExplicit: boolean;
    targetLink: string;
    linkInfo: NormalizedLinkInfo;
    quantity: number;
    storeName: string;
    buyerName: string;
    serviceType: string;
    orderType: 'REPORT_ALL_SOSMED' | 'SPAM_WA';
    rawPaymentStatus: string;
    paymentStatus: PaymentStatusCanonical;
    workStatus: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE';
    workerId: string;
    createdBy: string;
    notes: string;
    explicitId: string;
  }

  const extractedRows: ExtractedRow[] = [];
  let totalParsedRows = 0;
  let filteredOutCount = 0;
  const sourceTabsRead: string[] = [];
  const uniqueRefCounts = new Map<string, number>();

  for (const tab of tabs) {
    sourceTabsRead.push(tab.tabName);
    const cols = detectColumns(tab.headers);
    const sourceKey = normalizeSourceKey(sourceType, sourceRef, tab.tabName);

    for (const rawRow of tab.rows) {
      const cells = rawRow.cells;
      const getCell = (idx: number) => (idx >= 0 && idx < cells.length ? (cells[idx] || '').trim() : '');

      const storeName = getCell(cols.storeIdx);
      const buyerName = getCell(cols.buyerIdx);
      const targetLink = getCell(cols.linkIdx);
      const explicitOrderNo = getCell(cols.noOrderIdx);
      const serviceType = getCell(cols.serviceIdx) || 'Vote';
      const orderTypeRaw = getCell(cols.orderTypeIdx);

      if (!storeName && !buyerName && !targetLink && !explicitOrderNo) {
        continue;
      }

      totalParsedRows++;

      const sosmedOk = isSosmedRow({
        orderTypeRaw,
        serviceType,
        targetLink,
        sourceTab: tab.tabName,
      });

      const resolvedOrderType: 'REPORT_ALL_SOSMED' | 'SPAM_WA' =
        orderTypeRaw.toUpperCase() === 'SPAM_WA' || serviceType.toUpperCase().includes('SPAM')
          ? 'SPAM_WA'
          : 'REPORT_ALL_SOSMED';

      if (params.orderTypeFilter === 'REPORT_ALL_SOSMED' && !sosmedOk) {
        filteredOutCount++;
        continue;
      }
      if (params.orderTypeFilter === 'SPAM_WA' && resolvedOrderType !== 'SPAM_WA') {
        filteredOutCount++;
        continue;
      }

      // Date parsing (WIB)
      const rawDateVal = getCell(cols.dateIdx);
      const parsedDate = parseFlexibleWibDate(rawDateVal);
      let wibDate = parsedDate.wibDate;
      let isoTimestamp = parsedDate.isoTimestamp;
      let isDateExplicit = parsedDate.isDateExplicit;

      // Legacy CSV / Paste fallback when row date is empty and user selected a fallback date
      if (!wibDate && params.defaultDate && sourceType !== 'sheet_url') {
        wibDate = params.defaultDate;
        isoTimestamp = `${params.defaultDate}T08:00:00+07:00`;
      }

      if (params.targetWibDate && wibDate !== params.targetWibDate) {
        filteredOutCount++;
        continue;
      }

      const explicitRowNumRaw = getCell(cols.rowNumIdx);
      const parsedRowNum = parseInt(explicitRowNumRaw.replace(/[^\d]/g, ''), 10);
      const rowNumber = !Number.isNaN(parsedRowNum) && parsedRowNum > 0 ? parsedRowNum : rawRow.rowNumber;

      const qtyRaw = getCell(cols.qtyIdx);
      const quantity = parseInt(qtyRaw.replace(/[^\d]/g, ''), 10) || 0;

      const rawPaymentStatus = getCell(cols.paymentIdx);
      const paymentStatus = normalizePaymentStatus(rawPaymentStatus);
      const workStatus = normalizeWorkStatus(getCell(cols.workStatusIdx));

      const orderNoValidation = parseOrderNumberValidation(explicitOrderNo);
      if (orderNoValidation.valid) {
        const refKey = `${sourceKey}::${orderNoValidation.normalized}`;
        uniqueRefCounts.set(refKey, (uniqueRefCounts.get(refKey) || 0) + 1);
      }

      extractedRows.push({
        rowNumber,
        sourceTab: tab.tabName,
        sourceKey,
        sheetOrderNo: explicitOrderNo,
        orderNoValidation,
        wibDate,
        isoTimestamp: isoTimestamp || new Date().toISOString(),
        isDateExplicit,
        targetLink,
        linkInfo: normalizeTargetLink(targetLink),
        quantity,
        storeName,
        buyerName,
        serviceType,
        orderType: resolvedOrderType,
        rawPaymentStatus,
        paymentStatus,
        workStatus,
        workerId: getCell(cols.workerIdx),
        createdBy: getCell(cols.adminIdx) || 'Admin',
        notes: getCell(cols.notesIdx) || '-',
        explicitId: getCell(cols.idIdx),
      });
    }
  }

  // Second pass: match & classify every extracted Sosmed row
  const previewRows: PreviewImportRow[] = [];
  let matchedCount = 0;
  let alreadyImportedCount = 0;
  let doubtfulCount = 0;
  let historicalCount = 0;
  let needsCheckCount = 0;
  let unmatchedNewCount = 0;

  for (let idx = 0; idx < extractedRows.length; idx++) {
    const row = extractedRows[idx];
    const uniqueRef = row.orderNoValidation.valid
      ? `${row.sourceKey}::${row.orderNoValidation.normalized}`
      : `${row.sourceKey}::ROW_${row.rowNumber}`;
    const deterministicId = row.orderNoValidation.valid
      ? buildDeterministicOrderId(row.sourceKey, row.orderNoValidation.normalized)
      : `shp-tmp-${row.rowNumber}-${idx}`;

    const isDuplicateInBatch =
      row.orderNoValidation.valid && (uniqueRefCounts.get(uniqueRef) || 0) > 1;
    const orderNoIssue = isDuplicateInBatch ? 'DUPLICATE_IN_BATCH' : row.orderNoValidation.issue;

    // 1. Check direct already-imported by deterministic ID or source_ref marker
    const alreadyImportedHit = row.orderNoValidation.valid
      ? indexedExisting.find(
          (ex) =>
            ex.order.id === deterministicId ||
            (row.explicitId && ex.order.id === row.explicitId) ||
            (ex.order.notes || '').includes(`[SRC_REF:${uniqueRef}]`)
        )
      : (row.explicitId ? indexedExisting.find((ex) => ex.order.id === row.explicitId) : undefined);

    // 2. Gather candidate matches across existing Supabase orders
    const candidates: CandidateMatchInfo[] = [];
    const normIncomingStore = normalizeName(row.storeName);
    const normIncomingBuyer = normalizeName(row.buyerName);

    for (const ex of indexedExisting) {
      const linkCmp = compareLinks(row.linkInfo, ex.linkInfo);
      const dayDiff = diffCalendarDays(row.wibDate, ex.wibDate);
      const absDiff = dayDiff === null ? 999 : Math.abs(dayDiff);
      const sameQty = row.quantity > 0 && Number(ex.order.quantity) === row.quantity;
      const sameStore = Boolean(normIncomingStore && ex.normStore && normIncomingStore === ex.normStore);
      const sameBuyer = Boolean(normIncomingBuyer && ex.normBuyer && normIncomingBuyer === ex.normBuyer);
      const sameWorkOrder =
        row.orderNoValidation.valid &&
        ex.normWorkOrder !== '' &&
        ex.normWorkOrder === row.orderNoValidation.normalized;

      let score = 0;
      const reasons: string[] = [];

      if (ex.order.id === deterministicId) {
        score = 100;
        reasons.push('Referensi unik (sumber + no order) sudah ada di Supabase');
      } else if (absDiff === 0) {
        if (linkCmp === 'EXACT' && sameQty) {
          score = 100;
          reasons.push('Tanggal WIB, link target, dan jumlah unit cocok');
        } else if (linkCmp === 'EXACT') {
          score = 84;
          reasons.push(`Link & tanggal WIB cocok, jumlah berbeda (${row.quantity} vs ${ex.order.quantity})`);
        } else if (linkCmp === 'SIMILAR' && sameQty) {
          score = 78;
          reasons.push('Kemiripan link & jumlah unit cocok pada tanggal WIB sama');
        } else if (linkCmp === 'SIMILAR') {
          score = 68;
          reasons.push('Kemiripan link pada tanggal WIB sama');
        } else if (sameQty && (sameStore || sameBuyer)) {
          score = 65;
          reasons.push('Tanggal WIB, jumlah unit, dan toko/klien sama (cek perbedaan link)');
        } else if (sameWorkOrder) {
          score = 72;
          reasons.push('Nomor order sama pada tanggal WIB sama');
        }
      } else if (absDiff === 1) {
        if (linkCmp === 'EXACT' && sameQty) {
          score = 82;
          reasons.push(`Link & jumlah unit cocok pada H±1 WIB (${ex.wibDate})`);
        } else if (linkCmp === 'EXACT') {
          score = 72;
          reasons.push(`Link cocok pada H±1 WIB (${ex.wibDate}), jumlah berbeda`);
        } else if (linkCmp === 'SIMILAR' && (sameQty || sameStore || sameBuyer)) {
          score = 62;
          reasons.push(`Kemiripan link & data pada H±1 WIB (${ex.wibDate})`);
        } else if (sameQty && sameStore && sameBuyer) {
          score = 58;
          reasons.push(`Toko, klien, dan jumlah cocok pada H±1 WIB (${ex.wibDate})`);
        }
      } else if (absDiff > 1 && absDiff < 999) {
        if (linkCmp === 'EXACT' || (linkCmp === 'SIMILAR' && (sameQty || sameStore || sameBuyer))) {
          score = 52;
          reasons.push(`Kemiripan dengan order tanggal ${ex.wibDate} WIB`);
        }
      } else if (linkCmp === 'EXACT' && sameQty) {
        score = 55;
        reasons.push(`Link & jumlah sama (${ex.wibDate || 'tanggal tidak diketahui'})`);
      }

      if (score > 0) {
        candidates.push({
          supabaseId: ex.order.id,
          wibDate: ex.wibDate,
          storeName: ex.order.store_name || '-',
          buyerName: ex.order.buyer_name || '-',
          targetLink: ex.order.target_link || '-',
          quantity: Number(ex.order.quantity) || 0,
          serviceType: ex.order.service_type || '-',
          orderType: ex.order.order_type || 'REPORT_ALL_SOSMED',
          workOrder: ex.order.work_order || '-',
          paymentStatus: existingPaymentMap[ex.order.id] || (ex.order.payment_status ?? null),
          score,
          reason: reasons.join('; '),
          isSameWibDate: absDiff === 0,
          isNearWibDate: absDiff <= 1,
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const topCandidates = candidates.slice(0, 5);

    const issues: string[] = [];
    if (orderNoIssue === 'MISSING_ORDER_NO') issues.push('Nomor order Sheets hilang/kosong');
    if (orderNoIssue === 'AMBIGUOUS_ORDER_NO') issues.push('Nomor order Sheets ambigu/ganda');
    if (orderNoIssue === 'DUPLICATE_IN_BATCH') issues.push('Nomor order Sheets duplikat dalam file/tab ini');
    if (!row.isDateExplicit && !row.wibDate) issues.push('Tanggal WIB tidak valid atau kosong');
    if (!row.linkInfo.canonicalUrl) issues.push('Link target kosong/tidak valid');
    if (row.quantity <= 0) issues.push('Jumlah unit tidak valid (<= 0)');
    if (row.paymentStatus === 'UNKNOWN') issues.push('Status bayar tidak dikenali / kosong');

    let auditStatus: AuditStatus;
    let auditReason = '';
    let matchedSupabaseId: string | null = null;
    let matchedPaymentStatus: string | null = null;
    let canImport = false;
    let requiresOverride = false;

    const exactSameDayMatches = topCandidates.filter((c) => c.score === 100 && c.isSameWibDate);
    const nearDayCandidates = topCandidates.filter((c) => c.isNearWibDate);
    const historicalCandidates = topCandidates.filter((c) => !c.isNearWibDate);

    if (alreadyImportedHit) {
      auditStatus = 'ALREADY_IMPORTED';
      matchedSupabaseId = alreadyImportedHit.order.id;
      matchedPaymentStatus = existingPaymentMap[alreadyImportedHit.order.id] || (alreadyImportedHit.order.payment_status ?? null);
      auditReason = `Sudah pernah diimpor (${uniqueRef}) -> pertahankan ID ${matchedSupabaseId}`;
      alreadyImportedCount++;
    } else if (orderNoIssue !== 'NONE') {
      auditStatus = 'NEEDS_CHECK';
      auditReason = issues.join(' | ');
      needsCheckCount++;
      canImport = false;
    } else if (exactSameDayMatches.length === 1 && nearDayCandidates.length === 1) {
      auditStatus = 'MATCHED';
      matchedSupabaseId = exactSameDayMatches[0].supabaseId;
      matchedPaymentStatus = exactSameDayMatches[0].paymentStatus;
      auditReason = exactSameDayMatches[0].reason;
      matchedCount++;
    } else if (nearDayCandidates.length > 0) {
      auditStatus = 'DOUBTFUL_CANDIDATE';
      auditReason =
        exactSameDayMatches.length > 1
          ? `${exactSameDayMatches.length} kandidat cocok ditemukan — perlu keputusan admin`
          : nearDayCandidates[0].reason;
      doubtfulCount++;
      canImport = Boolean(row.wibDate && row.linkInfo.canonicalUrl && row.quantity > 0);
      requiresOverride = true;
    } else if (historicalCandidates.length > 0) {
      auditStatus = 'HISTORICAL_CANDIDATE';
      auditReason = historicalCandidates[0].reason;
      historicalCount++;
      canImport = Boolean(row.wibDate && row.linkInfo.canonicalUrl && row.quantity > 0);
      requiresOverride = true;
    } else if (
      !row.wibDate ||
      !row.linkInfo.canonicalUrl ||
      row.quantity <= 0 ||
      (!row.isDateExplicit && row.sourceTab.toUpperCase() === 'KELOLADATA') ||
      row.paymentStatus === 'UNKNOWN'
    ) {
      auditStatus = 'NEEDS_CHECK';
      auditReason = issues.length > 0 ? issues.join(' | ') : 'Data perlu verifikasi admin';
      needsCheckCount++;
      // Allow override only when essential fields exist; block broken link/qty/date
      canImport = Boolean(row.wibDate && row.linkInfo.canonicalUrl && row.quantity > 0);
      requiresOverride = canImport;
    } else {
      auditStatus = 'UNMATCHED_NEW';
      auditReason = 'Tidak ada kandidat pada rentang H-1..H+1 maupun tanggal lain; centang untuk konfirmasi impor';
      unmatchedNewCount++;
      canImport = true;
      requiresOverride = false;
    }

    const rowKey = `${row.sourceTab}:${row.rowNumber}:${row.orderNoValidation.normalized || 'NO_ORD'}:${idx}`;
    previewRows.push({
      rowKey,
      rowNumber: row.rowNumber,
      sourceTab: row.sourceTab,
      sourceKey: row.sourceKey,
      sheetOrderNo: row.sheetOrderNo,
      orderNoIssue,
      uniqueRef,
      deterministicId,
      wibDate: row.wibDate,
      createdAtIso: row.isoTimestamp,
      isDateExplicit: row.isDateExplicit,
      targetLink: row.targetLink,
      normalizedLink: row.linkInfo.canonicalUrl,
      quantity: row.quantity,
      storeName: row.storeName,
      buyerName: row.buyerName,
      clientDisplay: [row.storeName, row.buyerName].filter(Boolean).join(' / ') || '-',
      serviceType: row.serviceType,
      orderType: row.orderType,
      rawPaymentStatus: row.rawPaymentStatus || '-',
      paymentStatus: row.paymentStatus,
      workStatus: row.workStatus,
      workerId: row.workerId,
      createdBy: row.createdBy,
      notes: row.notes,
      auditStatus,
      auditReason,
      issues,
      candidates: topCandidates,
      matchedSupabaseId,
      matchedPaymentStatus,
      canImport,
      requiresOverride,
      defaultSelected: false, // Never assume rows are auto-ready without admin confirmation
    });
  }

  let existingSosmedOnTargetDate: number | null = null;
  if (params.targetWibDate) {
    existingSosmedOnTargetDate = indexedExisting.filter(
      (ex) => ex.wibDate === params.targetWibDate && ex.order.order_type === 'REPORT_ALL_SOSMED'
    ).length;
  }

  return {
    success: true,
    sourceKey: normalizeSourceKey(sourceType, sourceRef, sourceTabsRead[0] || tabPref),
    sourceLabel: sourceType === 'sheet_url' ? sourceRef : (params.sourceName || 'Manual CSV/Paste'),
    hasSecretKey,
    secretKeyWarning: hasSecretKey
      ? undefined
      : 'SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server. Pratinjau tersedia, namun konfirmasi simpan & penulisan gm_pay_order_status dinonaktifkan.',
    summary: {
      totalParsedRows,
      sosmedRowsCount: previewRows.length,
      filteredOutCount,
      matchedCount,
      alreadyImportedCount,
      doubtfulCount,
      historicalCount,
      needsCheckCount,
      unmatchedNewCount,
      existingSosmedOnTargetDate,
      sourceTabsRead,
    },
    rows: previewRows,
  };
}

export interface ConfirmImportParams extends PreviewRequestParams {
  selectedRowKeys: string[];
  allowDoubtfulOverrides?: string[];
  confirmedBy?: string;
}

export async function executeConfirmImport(
  adapter: ImportStorageAdapter,
  params: ConfirmImportParams
): Promise<ConfirmResult> {
  if (!adapter.hasSecretKey()) {
    return {
      success: false,
      importedCount: 0,
      skippedCount: 0,
      blockedCount: 0,
      failedCount: 0,
      results: [],
      error: 'Konfigurasi server tidak lengkap: SUPABASE_SECRET_KEY atau SUPABASE_SERVICE_ROLE_KEY wajib disetel di server sebelum mengimpor ke gm_pay_order_status.',
    };
  }

  const selectedSet = new Set((params.selectedRowKeys || []).map((k) => String(k).trim()).filter(Boolean));
  if (selectedSet.size === 0) {
    return {
      success: false,
      importedCount: 0,
      skippedCount: 0,
      blockedCount: 0,
      failedCount: 0,
      results: [],
      error: 'Pilih minimal satu entri yang akan dikonfirmasi untuk diimpor.',
    };
  }

  const overrideSet = new Set((params.allowDoubtfulOverrides || []).map((k) => String(k).trim()).filter(Boolean));

  // Re-evaluate against live DB state on server (zero trust in client match status)
  const freshPreview = await generateImportPreview(adapter, params);
  const selectedRows = freshPreview.rows.filter((r) => selectedSet.has(r.rowKey));

  if (selectedRows.length === 0) {
    return {
      success: false,
      importedCount: 0,
      skippedCount: 0,
      blockedCount: 0,
      failedCount: 0,
      results: [],
      error: 'Baris yang dipilih tidak ditemukan dalam pratinjau sumber saat ini.',
    };
  }

  const results: ConfirmItemResult[] = [];
  let importedCount = 0;
  let skippedCount = 0;
  let blockedCount = 0;
  let failedCount = 0;

  for (const row of selectedRows) {
    // 1. Preserve existing already-imported or matched orders strictly
    if (row.auditStatus === 'ALREADY_IMPORTED') {
      skippedCount++;
      results.push({
        rowKey: row.rowKey,
        sheetOrderNo: row.sheetOrderNo,
        uniqueRef: row.uniqueRef,
        outcome: 'SKIPPED_ALREADY_EXISTS',
        supabaseId: row.matchedSupabaseId || row.deterministicId,
        paymentStatus: row.matchedPaymentStatus || undefined,
        message: `Dilewati: sudah diimpor sebelumnya (${row.matchedSupabaseId || row.deterministicId}); ID dan status bayar tetap dipertahankan.`,
      });
      continue;
    }

    if (row.auditStatus === 'MATCHED') {
      skippedCount++;
      results.push({
        rowKey: row.rowKey,
        sheetOrderNo: row.sheetOrderNo,
        uniqueRef: row.uniqueRef,
        outcome: 'SKIPPED_MATCHED',
        supabaseId: row.matchedSupabaseId || undefined,
        paymentStatus: row.matchedPaymentStatus || undefined,
        message: `Dilewati: cocok dengan order Supabase ${row.matchedSupabaseId}; ID dan status bayar yang ada tetap dipertahankan.`,
      });
      continue;
    }

    // 2. Always block missing/ambiguous order numbers or invalid mandatory fields
    if (row.orderNoIssue !== 'NONE' || !row.canImport) {
      blockedCount++;
      results.push({
        rowKey: row.rowKey,
        sheetOrderNo: row.sheetOrderNo,
        uniqueRef: row.uniqueRef,
        outcome: 'BLOCKED_NEEDS_CHECK',
        message: `Ditandai perlu dicek & tidak diimpor: ${row.auditReason || row.issues.join(', ')}`,
      });
      continue;
    }

    // 3. Doubtful / Historical / Needs-check override guard
    if (row.requiresOverride && !overrideSet.has(row.rowKey)) {
      blockedCount++;
      results.push({
        rowKey: row.rowKey,
        sheetOrderNo: row.sheetOrderNo,
        uniqueRef: row.uniqueRef,
        outcome: 'BLOCKED_REQUIRES_OVERRIDE',
        message: `Memerlukan konfirmasi eksplisit admin terhadap kandidat/catatan: ${row.auditReason}`,
      });
      continue;
    }

    // 4. Insert new order with deterministic ID tied to (sourceKey, sheetOrderNo)
    const formattedText = buildFormattedShopeeText({
      orderType: row.orderType,
      storeName: row.storeName,
      buyerName: row.buyerName,
      serviceType: row.serviceType,
      quantity: row.quantity,
      targetLink: row.targetLink,
      notes: row.notes,
    });

    const workOrderVal = row.sheetOrderNo.trim();
    const orderPayload: Record<string, any> = {
      id: row.deterministicId,
      order_type: row.orderType,
      store_name: row.storeName || '-',
      buyer_name: row.buyerName || '-',
      service_type: row.serviceType || 'Vote',
      quantity: row.quantity,
      target_link: row.targetLink,
      notes: row.notes || '-',
      formatted_text: formattedText,
      worker_id: row.workerId || null,
      work_order: workOrderVal,
      status: row.workStatus || 'DONE',
      created_by: row.createdBy || params.confirmedBy || 'Admin',
      created_at: row.createdAtIso,
    };

    const insertRes = await adapter.insertShopeeOrder(orderPayload);
    if (insertRes.error) {
      if (insertRes.duplicate) {
        skippedCount++;
        results.push({
          rowKey: row.rowKey,
          sheetOrderNo: row.sheetOrderNo,
          uniqueRef: row.uniqueRef,
          outcome: 'SKIPPED_ALREADY_EXISTS',
          supabaseId: row.deterministicId,
          message: `Dilewati: referensi unik ${row.uniqueRef} (${row.deterministicId}) sudah terdaftar di shopee_orders.`,
        });
      } else {
        failedCount++;
        results.push({
          rowKey: row.rowKey,
          sheetOrderNo: row.sheetOrderNo,
          uniqueRef: row.uniqueRef,
          outcome: 'FAILED_SHOPEE_INSERT',
          message: `Gagal menyimpan order ke shopee_orders: ${insertRes.error}`,
        });
      }
      continue;
    }

    // 5. Carry original payment status to gm_pay_order_status on server; rollback on failure
    const effectivePaymentStatus =
      row.paymentStatus !== 'UNKNOWN'
        ? row.paymentStatus
        : (row.rawPaymentStatus && row.rawPaymentStatus !== '-' ? row.rawPaymentStatus.trim().toUpperCase() : 'UNPAID');

    const payRes = await adapter.writePaymentStatus({
      orderId: row.deterministicId,
      paymentStatus: effectivePaymentStatus,
      rawPaymentStatus: row.rawPaymentStatus,
      sourceRef: row.uniqueRef,
      sheetOrderNo: row.sheetOrderNo,
      updatedBy: params.confirmedBy || 'admin',
    });

    if (payRes.error) {
      const rollbackRes = await adapter.deleteShopeeOrder(row.deterministicId);
      failedCount++;
      results.push({
        rowKey: row.rowKey,
        sheetOrderNo: row.sheetOrderNo,
        uniqueRef: row.uniqueRef,
        outcome: 'FAILED_PAYMENT_STATUS',
        supabaseId: row.deterministicId,
        paymentStatus: effectivePaymentStatus,
        rollbackSucceeded: !rollbackRes.error,
        message: rollbackRes.error
          ? `Gagal menulis gm_pay_order_status (${payRes.error}) DAN rollback shopee_orders gagal (${rollbackRes.error})`
          : `Gagal menulis gm_pay_order_status (${payRes.error}); order ${row.deterministicId} telah di-rollback agar tidak tercatat berhasil.`,
      });
      continue;
    }

    importedCount++;
    results.push({
      rowKey: row.rowKey,
      sheetOrderNo: row.sheetOrderNo,
      uniqueRef: row.uniqueRef,
      outcome: 'IMPORTED',
      supabaseId: row.deterministicId,
      paymentStatus: effectivePaymentStatus,
      message: `Berhasil diimpor (${row.deterministicId}) dengan status bayar ${effectivePaymentStatus}.`,
    });
  }

  // Strictly never report a failed payment status write (or shopee insert failure) as successful!
  const overallSuccess = failedCount === 0;
  return {
    success: overallSuccess,
    importedCount,
    skippedCount,
    blockedCount,
    failedCount,
    results,
    error: overallSuccess
      ? undefined
      : `${failedCount} entri gagal disimpan ke gm_pay_order_status / shopee_orders (lihat rincian per baris).`,
  };
}

export const DEFAULT_WORKER_BOT_CUTOFF_WIB = '2026-12-01';
export const DEFAULT_AUTO_CREATE_FROM_WIB = '2026-12-01';

export function cleanWorkerValue(raw: string | null | undefined): string {
  const s = String(raw || '').trim();
  const low = s.toLowerCase();
  if (!s || /^[-–—]+$/.test(s) || low === 'null' || low === 'none' || low === 'undefined' || low === 'n/a' || low === 'menunggu take') {
    return '';
  }
  return s;
}

/** Use only after the caller has matched channel, WIB date, store, buyer and quantity. */
export function pickBlankTargetAssignmentOrder(orders: ExistingOrderRecord[], sheetNumber: string) {
  if (orders.length === 1) return orders[0];
  const number = cleanWorkerValue(sheetNumber).toUpperCase();
  if (!number) return undefined;
  const hasNumber = (order: ExistingOrderRecord) => cleanWorkerValue(order.work_order).toUpperCase() === number;
  const manual = orders.filter(order =>
    !order.id.startsWith('shp-bot-') && normalizeTargetLink(order.target_link).canonicalUrl &&
    (!cleanWorkerValue(order.work_order) || hasNumber(order))
  );
  if (manual.length === 1 && orders.every(order => order.id === manual[0].id ||
      (hasNumber(order) && order.id.startsWith('shp-bot-') && !normalizeTargetLink(order.target_link).canonicalUrl))) {
    return manual[0];
  }
  const numbered = orders.filter(hasNumber);
  return numbered.length === 1 ? numbered[0] : undefined;
}

export function normalizeAdminCreator(rawAdmin: string | null | undefined): string {
  const clean = String(rawAdmin || '').trim();
  const low = clean.toLowerCase().replace(/\s+/g, ' ');
  if (!low || low === '-' || low === 'null') return 'sheet_bot';
  if (low === 'ciel' || low === 'admin c' || low === 'adminc' || low === 'cika' || low === 'admincika') return 'cika';
  if (low === 'admin e' || low === 'admine' || low === 'era' || low === 'adminera') return 'era';
  if (low === 'arok' || low === 'admin arok' || low === 'adminarok' || low === 'ali') return 'arok';
  if (low === 'vira' || low === 'admin vira' || low === 'adminvira') return 'vira';
  if (low === 'gm agency' || low === 'owner' || low === 'gmowner') return 'owner';
  return low;
}

export function buildBotSheetDeterministicId(params: {
  sheetTab: string;
  sheetOrderNo: string;
  wibDate: string | null;
  storeName: string;
  buyerName: string;
  targetLink: string;
  quantity: number;
}): string {
  const tabSlug = params.sheetTab.toUpperCase().includes('SPAM') ? 'wa' : 'sosmed';
  const cleanOrderNo = (params.sheetOrderNo || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  if (cleanOrderNo && cleanOrderNo.length >= 3) {
    return `shp-bot-${tabSlug}-${cleanOrderNo}`;
  }
  const digest = crypto
    .createHash('sha1')
    .update(
      `${tabSlug}|${params.wibDate || ''}|${normalizeName(params.storeName)}|${normalizeName(params.buyerName)}|${normalizeTargetLink(params.targetLink).canonicalUrl}|${params.quantity}`
    )
    .digest('hex')
    .slice(0, 12);
  return `shp-bot-${tabSlug}-${digest}`;
}

export interface WorkerSyncParams {
  sourceType?: ImportSourceType;
  sheetUrl?: string;
  tabName?: SpreadsheetTabPreference;
  csvText?: string;
  sosmedCsvText?: string;
  spamWaCsvText?: string;
  minWibDate?: string;
  autoCreateMissing?: boolean;
  autoCreateMinWibDate?: string;
  dryRun?: boolean;
  prebuiltTabs?: ParsedSheetTabResult[];
  strictSheetRows?: boolean;
  reflectSheetWorkers?: boolean;
  changedAssignmentRows?: ReadonlyMap<string, { worker: boolean; number: boolean }>;
}

export interface WorkerSyncMatchedItem {
  sheetTab: string;
  rowNumber: number;
  sheetOrderNo: string;
  wibDate: string | null;
  storeName: string;
  buyerName: string;
  targetLink: string;
  quantity: number;
  sheetWorker: string;
  matchedOrderId: string;
  previousWorker: string;
  nextWorker: string;
  workOrderUpdated: string | null;
  status: 'UPDATED' | 'CREATED' | 'ALREADY_SYNCED' | 'WAITING_TAKE' | 'AMBIGUOUS' | 'FAILED_UPDATE';
  matchReason: string;
  createdOrder?: ExistingOrderRecord;
  error?: string;
}

export interface WorkerSyncUnmatchedItem {
  sheetTab: string;
  rowNumber: number;
  sheetOrderNo: string;
  wibDate: string | null;
  storeName: string;
  buyerName: string;
  targetLink: string;
  quantity: number;
  sheetWorker: string;
  reason: string;
}

export interface WorkerSyncResult {
  success: boolean;
  dryRun: boolean;
  minWibDate: string;
  autoCreateMissing: boolean;
  autoCreateMinWibDate: string;
  tabsRead: string[];
  totalSheetRows: number;
  filteredOutOldRows: number;
  matchedCount: number;
  updatedWorkersCount: number;
  updatedWorkOrdersCount: number;
  createdOrdersCount: number;
  waitingTakeCount: number;
  alreadySyncedCount: number;
  ambiguousCount: number;
  unmatchedCount: number;
  failedCount: number;
  matchedItems: WorkerSyncMatchedItem[];
  unmatchedItems: WorkerSyncUnmatchedItem[];
  error?: string;
}

function scoreBotSheetMatch(params: {
  sheetOrderNo: string;
  sheetWibDate: string | null;
  sheetLinkInfo: NormalizedLinkInfo;
  sheetQty: number;
  normSheetStore: string;
  normSheetBuyer: string;
  rawSheetBuyer?: string;
  sheetOrderType: 'REPORT_ALL_SOSMED' | 'SPAM_WA';
  ex: {
    order: ExistingOrderRecord;
    wibDate: string | null;
    linkInfo: NormalizedLinkInfo;
    normStore: string;
    normBuyer: string;
    normWorkOrder: string;
  };
}): { score: number; reason: string } {
  const {
    sheetOrderNo,
    sheetWibDate,
    sheetLinkInfo,
    sheetQty,
    normSheetStore,
    normSheetBuyer,
    rawSheetBuyer,
    sheetOrderType,
    ex,
  } = params;

  const normNoOrder = sheetOrderNo.trim().toUpperCase();
  const sameWorkOrder = Boolean(normNoOrder && ex.normWorkOrder && normNoOrder === ex.normWorkOrder);
  const linkCmp = compareLinks(sheetLinkInfo, ex.linkInfo);
  const dayDiff = diffCalendarDays(sheetWibDate, ex.wibDate);
  const absDiff = dayDiff === null ? 999 : Math.abs(dayDiff);
  const sameQty = sheetQty > 0 && Number(ex.order.quantity) === sheetQty;
  const sameStore = Boolean(normSheetStore && ex.normStore && normSheetStore === ex.normStore);
  const buyerCmp = rawSheetBuyer !== undefined
    ? isBuyerCompatible(rawSheetBuyer, ex.order.buyer_name)
    : (Boolean(normSheetBuyer && ex.normBuyer && normSheetBuyer === ex.normBuyer) ? 'EXACT' : 'NONE');
  const sameBuyer = buyerCmp !== 'NONE';
  const sameOrderType = (ex.order.order_type || 'REPORT_ALL_SOSMED') === sheetOrderType;

  // Hard date window unless work_order already matches identically
  if (!sameWorkOrder && absDiff > 1) {
    return { score: 0, reason: '' };
  }

  let score = 0;
  const reasons: string[] = [];

  if (sameWorkOrder) {
    score += 120;
    reasons.push(`No Order ${normNoOrder} cocok`);
  }

  if (linkCmp === 'EXACT') {
    score += 50;
    reasons.push(sheetLinkInfo.hostGroup === 'phone' ? 'Nomor target WA cocok' : 'Link target cocok');
  } else if (linkCmp === 'SIMILAR') {
    score += 25;
    reasons.push('Handle/link mirip');
  }

  if (absDiff === 0) {
    score += 30;
    reasons.push('Tanggal WIB sama');
  } else if (absDiff === 1) {
    score += 12;
    reasons.push(`Tanggal H±1 WIB (${ex.wibDate})`);
  }

  if (sameQty) {
    score += 20;
    reasons.push('Jumlah sama');
  }
  if (sameStore) {
    score += 12;
    reasons.push('Store sama');
  }
  if (buyerCmp === 'EXACT') {
    score += 15;
    reasons.push('Pembeli sama');
  } else if (buyerCmp === 'BASE') {
    score += 12;
    reasons.push('Pembeli cocok (tanpa akhiran)');
  }
  if (sameOrderType) {
    score += 5;
  }

  // Fallback when Store + Buyer + Qty + exact WIB date match uniquely (covers #ERROR!, text notes, or shortened URLs like vm.tiktok vs full URL)
  if (linkCmp === 'NONE' && absDiff === 0 && sameStore && sameBuyer && sameQty) {
    score += 15;
    reasons.push('Toko + Klien + Jumlah + Tanggal WIB sama');
  }

  // Require reliable evidence
  if (!sameWorkOrder && linkCmp === 'EXACT' && absDiff === 0 && !sameQty && !(sameStore && sameBuyer)) {
    return { score: 0, reason: '' };
  }

  if (score < 85) {
    return { score: 0, reason: '' };
  }

  return { score, reason: reasons.join('; ') };
}

export function matchWebhookShopeeOrder(
  orders: ExistingOrderRecord[],
  payload: {
    row_id?: string;
    no_order?: string;
    work_order?: string;
    target_link?: string;
    no_target?: string;
    store_name?: string;
    buyer_name?: string;
    quantity?: number | string;
    tanggal?: string;
    order_type?: string;
  }
): ExistingOrderRecord | null {
  const cleanRowId = String(payload.row_id || '').trim();
  if (cleanRowId) {
    const byId = orders.find((o) => o.id === cleanRowId);
    if (byId) return byId;
  }

  const sheetOrderNo = String(payload.no_order || payload.work_order || '').trim();
  const normNoOrder = sheetOrderNo.toUpperCase();
  if (normNoOrder) {
    const byWo = orders.filter((o) => (o.work_order || '').trim().toUpperCase() === normNoOrder);
    if (byWo.length === 1) return byWo[0];
  }

  const rawTarget = String(payload.target_link || payload.no_target || '').trim();
  const sheetLinkInfo = normalizeTargetLink(rawTarget);
  const parsedDate = parseFlexibleWibDate(payload.tanggal || '');
  const sheetQty = parseInt(String(payload.quantity || '').replace(/[^\d]/g, ''), 10) || 0;
  const normSheetStore = normalizeName(payload.store_name);
  const normSheetBuyer = normalizeName(payload.buyer_name);
  const sheetOrderType: 'REPORT_ALL_SOSMED' | 'SPAM_WA' =
    String(payload.order_type || '').toUpperCase() === 'SPAM_WA' || Boolean(payload.no_target)
      ? 'SPAM_WA'
      : 'REPORT_ALL_SOSMED';

  if (!sheetLinkInfo.canonicalUrl && (!normSheetStore || !normSheetBuyer)) {
    return null;
  }

  let bestOrder: ExistingOrderRecord | null = null;
  let bestScore = 0;
  let tied = false;

  for (const order of orders) {
    const res = scoreBotSheetMatch({
      sheetOrderNo,
      sheetWibDate: parsedDate.wibDate || toWibDateString(new Date()),
      sheetLinkInfo,
      sheetQty,
      normSheetStore,
      normSheetBuyer,
      sheetOrderType,
      ex: {
        order,
        wibDate: toWibDateString(order.created_at),
        linkInfo: normalizeTargetLink(order.target_link || ''),
        normStore: normalizeName(order.store_name),
        normBuyer: normalizeName(order.buyer_name),
        normWorkOrder: (order.work_order || '').trim().toUpperCase(),
      },
    });
    if (res.score > bestScore) {
      bestScore = res.score;
      bestOrder = order;
      tied = false;
    } else if (res.score > 0 && res.score === bestScore) {
      tied = true;
    }
  }

  return tied ? null : bestOrder;
}

export async function syncWorkersFromBotSheets(
  adapter: ImportStorageAdapter,
  params: WorkerSyncParams
): Promise<WorkerSyncResult> {
  const sourceType: ImportSourceType = params.sourceType || (params.sheetUrl ? 'sheet_url' : 'csv');
  // Empty by default so matching & syncing also covers older existing orders (data lama)
  const minWibDate = params.minWibDate !== undefined ? params.minWibDate.trim() : '';
  const autoCreateMissing = params.autoCreateMissing !== false;
  const autoCreateMinWibDate =
    params.autoCreateMinWibDate !== undefined ? params.autoCreateMinWibDate.trim() : DEFAULT_AUTO_CREATE_FROM_WIB;
  const dryRun = Boolean(params.dryRun);

  let tabs: ParsedSheetTabResult[] = params.prebuiltTabs || [];
  if (tabs.length === 0) {
    if (sourceType === 'sheet_url') {
      const sheetUrl = (params.sheetUrl || '').trim();
      if (!sheetUrl) {
        throw new Error('URL Google Spreadsheet wajib diisi untuk sinkronisasi worker.');
      }
      tabs = await fetchGoogleSheetTabs(sheetUrl, params.tabName || 'BOT_BOTH');
    } else {
      const collected: ParsedSheetTabResult[] = [];
      if (params.sosmedCsvText && params.sosmedCsvText.trim()) {
        const parsed = parseDelimitedText(params.sosmedCsvText.trim());
        collected.push({ tabName: 'REPORT ALL SOSMED', headers: parsed.headers, rows: parsed.rows });
      }
      if (params.spamWaCsvText && params.spamWaCsvText.trim()) {
        const parsed = parseDelimitedText(params.spamWaCsvText.trim());
        collected.push({ tabName: 'JASA SPAM WHATSAPP', headers: parsed.headers, rows: parsed.rows });
      }
      if (collected.length === 0 && params.csvText && params.csvText.trim()) {
        const parsed = parseDelimitedText(params.csvText.trim());
        const headerStr = parsed.headers.join(' ').toLowerCase();
        const inferredTab =
          params.tabName === 'REPORT ALL SOSMED' || params.tabName === 'JASA SPAM WHATSAPP'
            ? params.tabName
            : headerStr.includes('no target') || headerStr.includes('link bukti')
              ? 'JASA SPAM WHATSAPP'
              : 'REPORT ALL SOSMED';
        collected.push({ tabName: inferredTab, headers: parsed.headers, rows: parsed.rows });
      }
      if (collected.length === 0) {
        throw new Error('Masukkan data CSV/Paste dari tab REPORT ALL SOSMED atau JASA SPAM WHATSAPP.');
      }
      tabs = collected;
    }
  }

  const fetchFromWib = params.strictSheetRows && minWibDate
    ? (shiftWibDate(minWibDate, -1) || minWibDate)
    : undefined;
  const existingOrders = await adapter.fetchExistingOrders(fetchFromWib);
  const activeOrders = params.strictSheetRows ? existingOrders.filter(order => order.created_by !== '__DELETED__') : existingOrders;
  const indexedOrders = activeOrders.map((order) => ({
    order,
    wibDate: toWibDateString(order.created_at),
    linkInfo: normalizeTargetLink(order.target_link || ''),
    normStore: normalizeName(order.store_name),
    normBuyer: normalizeName(order.buyer_name),
    normWorkOrder: (order.work_order || '').trim().toUpperCase(),
  }));
  const strictKey = (type: string, date: string | null, qty: number, store: string, buyer: string, link: string) =>
    JSON.stringify([type, date, qty, store, buyer, link]);
  const strictOrders = new Map<string, typeof indexedOrders>();
  const strictDetails = new Map<string, typeof indexedOrders>();
  const exactSheetIdentities = new Set<string>();
  const fallbackSheetCounts = new Map<string, number>();
  const fallbackSignature = (qty: number, store: string, link: string, buyerBase: string) =>
    JSON.stringify([qty, store, link || buyerBase]);
  if (params.strictSheetRows) {
    for (const item of indexedOrders) {
      const key = strictKey(item.order.order_type, item.wibDate, Number(item.order.quantity),
        item.normStore, item.normBuyer, item.linkInfo.canonicalUrl);
      const entries = strictOrders.get(key) || [];
      entries.push(item);
      strictOrders.set(key, entries);
      const detailKey = strictKey(item.order.order_type, item.wibDate, Number(item.order.quantity),
        item.normStore, item.normBuyer, '');
      const matches = strictDetails.get(detailKey) || [];
      matches.push(item);
      strictDetails.set(detailKey, matches);
    }
    for (const tab of tabs) {
      const cols = detectColumns(tab.headers);
      const isSpamTab = tab.tabName.toUpperCase().includes('SPAM') || tab.tabName.toUpperCase().includes('WHATSAPP');
      const tabType = isSpamTab ? 'SPAM_WA' : 'REPORT_ALL_SOSMED';
      for (const row of tab.rows) {
        const wDate = parseFlexibleWibDate(row.cells[cols.dateIdx]).wibDate;
        const qVal = readSheetQuantity(row.cells[cols.qtyIdx] || '');
        const sNorm = normalizeName(row.cells[cols.storeIdx]);
        const bNorm = normalizeName(row.cells[cols.buyerIdx]);
        const lNorm = normalizeTargetLink(row.cells[cols.linkIdx] || '').canonicalUrl;
        const rowIdKey = strictKey(tabType, wDate, qVal, sNorm, bNorm, lNorm);
        exactSheetIdentities.add(rowIdKey);
        if (!strictOrders.has(rowIdKey) && sNorm && qVal > 0 && (lNorm || normalizeBuyerBase(row.cells[cols.buyerIdx]))) {
          const fbKey = fallbackSignature(qVal, sNorm, lNorm, normalizeBuyerBase(row.cells[cols.buyerIdx]));
          fallbackSheetCounts.set(fbKey, (fallbackSheetCounts.get(fbKey) || 0) + 1);
        }
      }
    }
  }

  const usedOrderIds = new Set<string>();
  const seenExistingIds = new Set(existingOrders.map((o) => o.id));
  const sheetOccurrences = new Map<string, number>();
  const matchedItems: WorkerSyncMatchedItem[] = [];
  const unmatchedItems: WorkerSyncUnmatchedItem[] = [];
  const tabsRead: string[] = [];

  let totalSheetRows = 0;
  let filteredOutOldRows = 0;
  let matchedCount = 0;
  let updatedWorkersCount = 0;
  let updatedWorkOrdersCount = 0;
  let createdOrdersCount = 0;
  let waitingTakeCount = 0;
  let alreadySyncedCount = 0;
  let ambiguousCount = 0;
  let failedCount = 0;

  for (const tab of tabs) {
    tabsRead.push(tab.tabName);
    const cols = detectColumns(tab.headers);
    const isSpamTab = tab.tabName.toUpperCase().includes('SPAM') || tab.tabName.toUpperCase().includes('WHATSAPP');
    const sheetIdentity = (cells: string[]) => strictKey(
      isSpamTab ? 'SPAM_WA' : 'REPORT_ALL_SOSMED',
      parseFlexibleWibDate(cells[cols.dateIdx]).wibDate,
      readSheetQuantity(cells[cols.qtyIdx] || ''),
      normalizeName(cells[cols.storeIdx]), normalizeName(cells[cols.buyerIdx]),
      normalizeTargetLink(cells[cols.linkIdx] || '').canonicalUrl
    );
    const repeatedSheetKeys = new Map<string, number>();
    const numberedSheetKeys = new Map<string, number>();
    if (params.strictSheetRows) {
      for (const row of tab.rows) {
        const key = sheetIdentity(row.cells);
        repeatedSheetKeys.set(key, (repeatedSheetKeys.get(key) || 0) + 1);
        const numberedKey = JSON.stringify([key, cleanWorkerValue(row.cells[cols.noOrderIdx]).toUpperCase()]);
        numberedSheetKeys.set(numberedKey, (numberedSheetKeys.get(numberedKey) || 0) + 1);
      }
    }

    for (const rawRow of tab.rows) {
      const changedFields = params.changedAssignmentRows?.get(tab.tabName + ':' + rawRow.rowNumber);
      if (params.changedAssignmentRows && !changedFields) continue;
      const cells = rawRow.cells;
      const getCell = (idx: number) => (idx >= 0 && idx < cells.length ? (cells[idx] || '').trim() : '');

      const storeName = getCell(cols.storeIdx);
      const buyerName = getCell(cols.buyerIdx);
      const targetLink = getCell(cols.linkIdx);
      const sheetOrderNo = cleanWorkerValue(getCell(cols.noOrderIdx));
      const workerId = cleanWorkerValue(getCell(cols.workerIdx));
      const serviceType = getCell(cols.serviceIdx);
      const adminRaw = getCell(cols.adminIdx);
      const notesRaw = getCell(cols.notesIdx);
      const rawWorkStatus = getCell(cols.workStatusIdx);

      // Skip rows without any real order identity (e.g., footer cells with only PAID / numbers)
      if (!storeName && !buyerName && !targetLink && !sheetOrderNo) {
        continue;
      }
      if (!storeName && !targetLink && !sheetOrderNo) {
        continue;
      }

      totalSheetRows++;

      const rawDateVal = getCell(cols.dateIdx);
      const parsedDate = parseFlexibleWibDate(rawDateVal);
      const wibDate = parsedDate.wibDate;

      if ((params.strictSheetRows && (!wibDate || (!cleanWorkerValue(sheetOrderNo) && !(params.reflectSheetWorkers && workerId)))) ||
          (minWibDate && wibDate && wibDate < minWibDate)) {
        filteredOutOldRows++;
        continue;
      }

      const qtyRaw = getCell(cols.qtyIdx);
      const quantity = params.strictSheetRows
        ? readSheetQuantity(qtyRaw)
        : parseInt(qtyRaw.replace(/[^\d]/g, ''), 10) || 1;
      const linkInfo = normalizeTargetLink(targetLink);
      const normSheetStore = normalizeName(storeName);
      const normSheetBuyer = normalizeName(buyerName);
      const sheetOrderType: 'REPORT_ALL_SOSMED' | 'SPAM_WA' =
        params.strictSheetRows ? (isSpamTab ? 'SPAM_WA' : 'REPORT_ALL_SOSMED')
        : isSpamTab && !isSosmedRow({ orderTypeRaw: '', serviceType, targetLink, sourceTab: tab.tabName })
          ? 'SPAM_WA'
          : (serviceType.toUpperCase().includes('SPAM') || isSpamTab ? 'SPAM_WA' : 'REPORT_ALL_SOSMED');

      const occurrenceKey = JSON.stringify([tab.tabName, wibDate, sheetOrderNo, normSheetStore, normSheetBuyer, linkInfo.canonicalUrl, quantity]);
      const occurrence = (sheetOccurrences.get(occurrenceKey) || 0) + 1;
      sheetOccurrences.set(occurrenceKey, occurrence);

      const candidates: Array<{ ex: typeof indexedOrders[number]; score: number; reason: string }> = [];
      const identity = strictKey(sheetOrderType, wibDate, quantity, normSheetStore, normSheetBuyer, linkInfo.canonicalUrl);
      const isBlankTarget = params.strictSheetRows && !linkInfo.canonicalUrl && Boolean(normSheetStore && normSheetBuyer && quantity > 0);
      const sameDetails = isBlankTarget ? strictDetails.get(identity) || [] : [];
      const blankTargetMatch = isBlankTarget ? pickBlankTargetAssignmentOrder(sameDetails.map(item => item.order), sheetOrderNo) : undefined;
      const repeatedBlankTargetNumber = isBlankTarget && (numberedSheetKeys.get(JSON.stringify([identity, sheetOrderNo.toUpperCase()])) || 0) > 1;
      if (isBlankTarget && sameDetails.length && (repeatedBlankTargetNumber || !blankTargetMatch ||
          ((repeatedSheetKeys.get(identity) || 0) > 1 &&
            (!sheetOrderNo || cleanWorkerValue(blankTargetMatch.work_order).toUpperCase() !== sheetOrderNo.toUpperCase())))) {
        ambiguousCount++;
        continue;
      }
      const orderCandidates = params.strictSheetRows
        ? isBlankTarget ? sameDetails.filter(item => item.order.id === blankTargetMatch?.id) : strictOrders.get(identity) || []
        : indexedOrders;
      let usedStrictFallback = false;
      if (params.strictSheetRows && orderCandidates.length === 0 && !isBlankTarget && normSheetStore && quantity > 0) {
        const fbSig = fallbackSignature(quantity, normSheetStore, linkInfo.canonicalUrl, normalizeBuyerBase(buyerName));
        const repeatedFb = (fallbackSheetCounts.get(fbSig) || 0) > 1;
        const fallbackMatches: Array<{ ex: typeof indexedOrders[number]; score: number; reason: string }> = [];
        for (const ex of indexedOrders) {
          if (usedOrderIds.has(ex.order.id)) continue;
          const exExactKey = strictKey(
            ex.order.order_type, ex.wibDate, Number(ex.order.quantity),
            ex.normStore, ex.normBuyer, ex.linkInfo.canonicalUrl
          );
          if (exactSheetIdentities.has(exExactKey)) continue;
          if (ex.normStore !== normSheetStore || Number(ex.order.quantity) !== quantity) continue;
          const dayDiff = diffCalendarDays(wibDate, ex.wibDate);
          const absDiff = dayDiff === null ? 999 : Math.abs(dayDiff);
          if (absDiff > 1) continue;
          const knownNo = cleanWorkerValue(ex.order.work_order);
          const sameNo = Boolean(sheetOrderNo && knownNo.toUpperCase() === sheetOrderNo.toUpperCase());
          if (knownNo && sheetOrderNo && !sameNo && !changedFields?.number) continue;
          const linkCmp = compareLinks(linkInfo, ex.linkInfo);
          const bothHaveTargets = Boolean(linkInfo.canonicalUrl && ex.linkInfo.canonicalUrl);
          if (bothHaveTargets && linkCmp !== 'EXACT') continue;
          const buyerCmp = isBuyerCompatible(buyerName, ex.order.buyer_name);
          const qualifies =
            (sameNo && (!bothHaveTargets || linkCmp === 'EXACT')) ||
            (!knownNo && bothHaveTargets && linkCmp === 'EXACT' && (buyerCmp !== 'NONE' || !ex.order.id.startsWith('shp-bot-'))) ||
            (!knownNo && !linkInfo.canonicalUrl && !ex.linkInfo.canonicalUrl && buyerCmp !== 'NONE' && !ex.order.id.startsWith('shp-bot-'));
          if (qualifies) {
            fallbackMatches.push({
              ex,
              score: sameNo ? 2 : 1,
              reason: sameNo
                ? 'No Order dan detail pesanan cocok (H±1/tab silang)'
                : 'Target, toko, jumlah, dan tanggal H±1 WIB cocok',
            });
          }
        }
        const topFbScore = fallbackMatches.reduce((m, c) => Math.max(m, c.score), 0);
        const topFbCount = fallbackMatches.filter((c) => c.score === topFbScore).length;
        if (fallbackMatches.length > 0 && (topFbCount > 1 || (topFbScore === 1 && repeatedFb))) {
          ambiguousCount++;
          continue;
        }
        if (fallbackMatches.length === 1) {
          usedStrictFallback = true;
          candidates.push(...fallbackMatches);
        }
      }
      if (!usedStrictFallback) {
        for (const ex of orderCandidates) {
          if (usedOrderIds.has(ex.order.id)) continue;
          if (params.strictSheetRows) {
            const knownNo = cleanWorkerValue(ex.order.work_order);
            const sameNo = Boolean(sheetOrderNo && knownNo.toUpperCase() === sheetOrderNo.toUpperCase());
            if ((knownNo && sheetOrderNo && !sameNo && !changedFields?.number) ||
                (!sameNo && !linkInfo.canonicalUrl && !blankTargetMatch)) continue;
            candidates.push({ ex, score: sameNo ? 2 : 1, reason: sameNo ? 'No Order dan baris spreadsheet cocok' : 'Tanggal WIB, target, toko, klien, dan jumlah cocok' });
            continue;
          }
          if (minWibDate && ex.wibDate && ex.wibDate < minWibDate && !(sheetOrderNo && ex.normWorkOrder === sheetOrderNo.toUpperCase())) {
            continue;
          }
          const scored = scoreBotSheetMatch({
            sheetOrderNo,
            sheetWibDate: wibDate,
            sheetLinkInfo: linkInfo,
            sheetQty: quantity,
            normSheetStore,
            normSheetBuyer,
            rawSheetBuyer: buyerName,
            sheetOrderType,
            ex,
          });
          if (scored.score > 0) {
            candidates.push({ ex, score: scored.score, reason: scored.reason });
          }
        }
      }

      candidates.sort((a, b) => b.score - a.score);

      const tied = candidates.length > 1 && candidates[0].score === candidates[1].score;
      if (params.strictSheetRows && params.reflectSheetWorkers &&
          (tied || (candidates[0]?.score === 1 &&
            ((repeatedSheetKeys.get(identity) || 0) > 1 || orderCandidates.length > 1)))) {
        ambiguousCount++;
        continue;
      }
      if (candidates.length === 0 || (params.strictSheetRows && tied && candidates[0].score === 1)) {
        // Sheet-first order: write it to GM Web if eligible under autoCreateMissing & autoCreateMinWibDate!
        const eligibleForCreate =
          autoCreateMissing &&
          (!params.strictSheetRows || Boolean(cleanWorkerValue(sheetOrderNo))) &&
          Boolean(storeName || sheetOrderNo) &&
          (!autoCreateMinWibDate || !wibDate || wibDate >= autoCreateMinWibDate);

        if (eligibleForCreate) {
          let detId = buildBotSheetDeterministicId({
            sheetTab: tab.tabName,
            sheetOrderNo,
            wibDate,
            storeName,
            buyerName,
            targetLink,
            quantity,
          });
          if (params.strictSheetRows && (seenExistingIds.has(detId) || occurrence > 1)) {
            const digest = crypto.createHash('sha256').update(occurrenceKey + '|' + occurrence).digest('hex').slice(0, 20);
            detId = `shp-bot-${isSpamTab ? 'wa' : 'sosmed'}-${digest}`;
          }

          if (!seenExistingIds.has(detId)) {
            const effectiveService = serviceType || (sheetOrderType === 'SPAM_WA' ? 'Chat' : 'Report Sosmed');
            const workStatusUpper = rawWorkStatus.toUpperCase();
            let parsedWorkStatus: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE' = 'READY';
            if (workStatusUpper.includes('DONE') || workStatusUpper.includes('SELESAI')) parsedWorkStatus = 'DONE';
            else if (workStatusUpper.includes('REKAP')) parsedWorkStatus = 'SUDAH DIREKAP';
            else if (workStatusUpper.includes('PROGRESS') || workStatusUpper.includes('PROGRES')) parsedWorkStatus = 'PROGRESS';
            else if (workStatusUpper.includes('PENDING')) parsedWorkStatus = 'PENDING';

            const effectiveCreatedAt = parsedDate.isoTimestamp || (wibDate ? `${wibDate}T08:00:00+07:00` : new Date().toISOString());
            const newOrder: ExistingOrderRecord = {
              id: detId,
              order_type: sheetOrderType,
              store_name: storeName || 'UMUM',
              buyer_name: buyerName || '-',
              service_type: effectiveService,
              quantity,
              target_link: targetLink || '-',
              notes: notesRaw || '',
              formatted_text: buildFormattedShopeeText({
                orderType: sheetOrderType,
                storeName: storeName || 'UMUM',
                buyerName: buyerName || '-',
                serviceType: effectiveService,
                quantity,
                targetLink: targetLink || '-',
                notes: notesRaw || '',
              }),
              worker_id: workerId,
              work_order: sheetOrderNo || '',
              status: parsedWorkStatus,
              created_by: normalizeAdminCreator(adminRaw),
              created_at: effectiveCreatedAt,
            };

            let insertErr: string | null = null;
            if (!dryRun) {
              const writer = adapter.insertBotShopeeOrder
                ? adapter.insertBotShopeeOrder.bind(adapter)
                : adapter.insertShopeeOrder.bind(adapter);
              const res = await writer(newOrder);
              if (res.error && !res.duplicate) {
                insertErr = res.error;
              }
            }

            if (insertErr) {
              failedCount++;
              matchedItems.push({
                sheetTab: tab.tabName,
                rowNumber: rawRow.rowNumber,
                sheetOrderNo,
                wibDate,
                storeName,
                buyerName,
                targetLink,
                quantity,
                sheetWorker: workerId,
                matchedOrderId: detId,
                previousWorker: '',
                nextWorker: workerId,
                workOrderUpdated: sheetOrderNo || null,
                status: 'FAILED_UPDATE',
                matchReason: 'Gagal menulis pesanan baru dari sheet ke web GM',
                error: insertErr,
              });
              continue;
            }

            seenExistingIds.add(detId);
            usedOrderIds.add(detId);
            indexedOrders.push({
              order: newOrder,
              wibDate: toWibDateString(effectiveCreatedAt),
              linkInfo,
              normStore: normSheetStore,
              normBuyer: normSheetBuyer,
              normWorkOrder: sheetOrderNo.toUpperCase(),
            });

            createdOrdersCount++;
            if (!workerId) waitingTakeCount++;
            matchedItems.push({
              sheetTab: tab.tabName,
              rowNumber: rawRow.rowNumber,
              sheetOrderNo,
              wibDate,
              storeName,
              buyerName,
              targetLink,
              quantity,
              sheetWorker: workerId,
              matchedOrderId: detId,
              previousWorker: '',
              nextWorker: workerId,
              workOrderUpdated: sheetOrderNo || null,
              status: 'CREATED',
              matchReason: 'Masuk spreadsheet lebih dulu — ditulis otomatis ke Web GM',
              createdOrder: newOrder,
            });
            continue;
          }
        }

        unmatchedItems.push({
          sheetTab: tab.tabName,
          rowNumber: rawRow.rowNumber,
          sheetOrderNo,
          wibDate,
          storeName,
          buyerName,
          targetLink,
          quantity,
          sheetWorker: workerId,
          reason:
            autoCreateMinWibDate && wibDate && wibDate < autoCreateMinWibDate
              ? `Order lama (${wibDate}) belum ada pasangan cocok di shopee_orders`
              : 'Order belum ditemukan di shopee_orders.',
        });
        continue;
      }

      if (tied && !(params.strictSheetRows && candidates[0].score === 2)) {
        ambiguousCount++;
        matchedItems.push({
          sheetTab: tab.tabName,
          rowNumber: rawRow.rowNumber,
          sheetOrderNo,
          wibDate,
          storeName,
          buyerName,
          targetLink,
          quantity,
          sheetWorker: workerId,
          matchedOrderId: candidates[0].ex.order.id,
          previousWorker: cleanWorkerValue(candidates[0].ex.order.worker_id),
          nextWorker: workerId,
          workOrderUpdated: null,
          status: 'AMBIGUOUS',
          matchReason: `Ada ${candidates.filter((c) => c.score === candidates[0].score).length} kandidat order identik (${candidates[0].reason})`,
        });
        continue;
      }

      const winner = candidates[0];
      usedOrderIds.add(winner.ex.order.id);
      matchedCount++;

      const prevWorker = cleanWorkerValue(winner.ex.order.worker_id);
      const prevWo = (winner.ex.order.work_order || '').trim();
      const patch: { worker_id?: string; work_order?: string } = {};

      if ((!changedFields || changedFields.worker) && workerId &&
          (params.strictSheetRows && !params.reflectSheetWorkers ? !prevWorker : workerId !== prevWorker)) {
        patch.worker_id = workerId;
      }
      if (sheetOrderNo && (!changedFields || changedFields.number) &&
          (!cleanWorkerValue(prevWo) || (changedFields?.number && sheetOrderNo !== prevWo))) {
        patch.work_order = sheetOrderNo;
      }

      if (Object.keys(patch).length === 0) {
        if (!workerId && !prevWorker) {
          waitingTakeCount++;
          matchedItems.push({
            sheetTab: tab.tabName,
            rowNumber: rawRow.rowNumber,
            sheetOrderNo,
            wibDate,
            storeName,
            buyerName,
            targetLink,
            quantity,
            sheetWorker: '',
            matchedOrderId: winner.ex.order.id,
            previousWorker: '',
            nextWorker: '',
            workOrderUpdated: null,
            status: 'WAITING_TAKE',
            matchReason: `${winner.reason} — menunggu worker take di WhatsApp/Sheet`,
          });
        } else {
          alreadySyncedCount++;
          matchedItems.push({
            sheetTab: tab.tabName,
            rowNumber: rawRow.rowNumber,
            sheetOrderNo,
            wibDate,
            storeName,
            buyerName,
            targetLink,
            quantity,
            sheetWorker: workerId || prevWorker,
            matchedOrderId: winner.ex.order.id,
            previousWorker: prevWorker,
            nextWorker: prevWorker,
            workOrderUpdated: null,
            status: 'ALREADY_SYNCED',
            matchReason: winner.reason,
          });
        }
        continue;
      }

      if (!dryRun && adapter.updateShopeeOrderWorker) {
        const updateRes = await adapter.updateShopeeOrderWorker(
          winner.ex.order.id, patch, params.strictSheetRows ? winner.ex.order : undefined
        );
        if (updateRes.error) {
          failedCount++;
          matchedItems.push({
            sheetTab: tab.tabName,
            rowNumber: rawRow.rowNumber,
            sheetOrderNo,
            wibDate,
            storeName,
            buyerName,
            targetLink,
            quantity,
            sheetWorker: workerId,
            matchedOrderId: winner.ex.order.id,
            previousWorker: prevWorker,
            nextWorker: patch.worker_id ?? prevWorker,
            workOrderUpdated: patch.work_order ?? null,
            status: 'FAILED_UPDATE',
            matchReason: winner.reason,
            error: updateRes.error,
          });
          continue;
        }
      }

      if (patch.worker_id !== undefined) updatedWorkersCount++;
      else if (!workerId && !prevWorker) waitingTakeCount++;
      if (patch.work_order !== undefined) updatedWorkOrdersCount++;

      matchedItems.push({
        sheetTab: tab.tabName,
        rowNumber: rawRow.rowNumber,
        sheetOrderNo,
        wibDate,
        storeName,
        buyerName,
        targetLink,
        quantity,
        sheetWorker: workerId || prevWorker,
        matchedOrderId: winner.ex.order.id,
        previousWorker: prevWorker,
        nextWorker: patch.worker_id ?? prevWorker,
        workOrderUpdated: patch.work_order ?? null,
        status: !workerId && !prevWorker ? 'WAITING_TAKE' : 'UPDATED',
        matchReason: winner.reason,
      });
    }
  }

  return {
    success: failedCount === 0,
    dryRun,
    minWibDate,
    autoCreateMissing,
    autoCreateMinWibDate,
    tabsRead,
    totalSheetRows,
    filteredOutOldRows,
    matchedCount,
    updatedWorkersCount,
    updatedWorkOrdersCount,
    createdOrdersCount,
    waitingTakeCount,
    alreadySyncedCount,
    ambiguousCount,
    unmatchedCount: unmatchedItems.length,
    failedCount,
    matchedItems,
    unmatchedItems,
    error: failedCount > 0 ? `${failedCount} order gagal diperbarui/ditulis ke Supabase.` : undefined,
  };
}
