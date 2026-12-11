import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

// Self-healing: if the user deletes the .env file, recreate it from process.env variables so Vite can build with correct variables
if (!fs.existsSync('.env')) {
  let envContent = '';
  if (process.env.VITE_SUPABASE_URL) envContent += `VITE_SUPABASE_URL=${process.env.VITE_SUPABASE_URL}\n`;
  if (process.env.VITE_SUPABASE_ANON_KEY) envContent += `VITE_SUPABASE_ANON_KEY=${process.env.VITE_SUPABASE_ANON_KEY}\n`;
  if (process.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY) envContent += `VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY=${process.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY}\n`;
  if (process.env.VITE_SUPABASE_PUBLISHABLE_KEY) envContent += `VITE_SUPABASE_PUBLISHABLE_KEY=${process.env.VITE_SUPABASE_PUBLISHABLE_KEY}\n`;
  if (process.env.GEMINI_API_KEY) envContent += `GEMINI_API_KEY=${process.env.GEMINI_API_KEY}\n`;
  if (process.env.APP_URL) envContent += `APP_URL=${process.env.APP_URL}\n`;
  
  if (envContent) {
    fs.writeFileSync('.env', envContent);
    console.log('✨ Recreated .env from process.env variables');
  }
}

dotenv.config();

import express from 'express';
import { createServer as createViteServer } from 'vite';
import { INITIAL_PRODUCTS } from './src/data/initialProducts';
import { Order, Product, PaymentStatus, MapsReview, ShopeeOrder } from './src/types';
import { createClient } from '@supabase/supabase-js';
import { loginHandler, meHandler, requireAuth, requireRole, saveAuthOverride, getSlotIndicatorName, AuthenticatedRequest } from './server/auth';
import { AssignmentField, changedAssignments, hasPrivateWorkerSheets, loadAssignmentSnapshot, readPrivateWorkerSheets, saveAssignmentSnapshot, snapshotAssignments, WorkerSheetConflict, writePrivateAssignment } from './server/privateWorkerSheets';
import {
  createSupabaseImportAdapter,
  generateImportPreview,
  executeConfirmImport,
  syncWorkersFromBotSheets,
  matchWebhookShopeeOrder,
  DEFAULT_AUTO_CREATE_FROM_WIB,
  isAllowedGoogleSheetUrl,
  isSosmedRow,
  parseFlexibleWibDate,
  shiftWibDate,
  toWibDateString,
  cleanWorkerValue,
  normalizeAdminCreator,
  buildBotSheetDeterministicId,
  buildFormattedShopeeText,
  SpreadsheetTabPreference,
} from './server/reportSosmedImport';
import {
  buildReportMapFromWebCheckout,
  buildReviewOrderFromWebCheckout,
  buildShopeeOrderFromWebCheckout,
  classifyWebCheckoutTarget,
  createSupabaseWebOrderAdapter,
  createWebOrdersStore,
} from './server/webOrdersStore';

const DEFAULT_SUPABASE_URL = 'https://bqzeriisoekksdkceciy.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJxemVyaWlzb2Vra3Nka2NlY2l5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwNzA0MTksImV4cCI6MjEwNTY0NjQxOX0.B697OaqSHOgp5Lrrme9HoZC2TmKLnonhVgW0uPjTWmg';

function decodeBase64String(str: string): string {
  try {
    return Buffer.from(str, 'base64').toString('utf-8');
  } catch {
    return '';
  }
}

function sanitizeSupabaseUrl(url: string | undefined): string {
  if (!url || typeof url !== 'string') return DEFAULT_SUPABASE_URL;
  const trimmed = url.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return DEFAULT_SUPABASE_URL;
  if (trimmed.includes('deimhhnkpucajdsgoafd')) return DEFAULT_SUPABASE_URL;
  return trimmed;
}

function sanitizeSupabaseKey(key: string | undefined): string {
  if (!key || typeof key !== 'string') return DEFAULT_SUPABASE_ANON_KEY;
  const trimmed = key.trim();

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

  if (isValidJwtForNewProject(trimmed)) {
    return trimmed;
  }

  const parts = trimmed.split('.');
  for (let i = 0; i <= parts.length - 3; i++) {
    const candidate = parts.slice(i, i + 3).join('.');
    if (isValidJwtForNewProject(candidate)) {
      return candidate;
    }
  }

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

const rawSupabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
const rawSupabaseKey =
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  DEFAULT_SUPABASE_ANON_KEY;

const supabaseUrl = sanitizeSupabaseUrl(rawSupabaseUrl);
const supabaseAnonKey = sanitizeSupabaseKey(rawSupabaseKey);

const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
const supabase = isSupabaseConfigured ? createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  }
}) : null;

// Track if Supabase failed or reached quota limit on server
let serverSupabaseFailed = false;

function isSupabaseQuotaError(err: any): boolean {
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

if (supabase) {
  console.log('⚡ Server: Supabase client initialized successfully!');
} else {
  console.warn('📦 Server: Running with local JSON database fallback.');
}

const app = express();

// Parse CLI arguments (--port 3000, --host 0.0.0.0) and environment variables
const cliArgs = process.argv.slice(2);
let argPort: number | undefined;
let argHost: string | undefined;
for (let i = 0; i < cliArgs.length; i++) {
  if ((cliArgs[i] === '--port' || cliArgs[i] === '-p') && cliArgs[i + 1]) {
    argPort = parseInt(cliArgs[i + 1], 10);
  }
  if ((cliArgs[i] === '--host' || cliArgs[i] === '-h') && cliArgs[i + 1]) {
    argHost = cliArgs[i + 1];
  }
}

const PORT = Number(process.env.PORT) || argPort || 3000;
const HOST = process.env.HOST || argHost || '0.0.0.0';

// Gracefully ignore WebSocket HMR port errors
process.on('uncaughtException', (err: any) => {
  if (err?.message && (err.message.includes('24678') || err.message.includes('WebSocket server error'))) {
    console.warn('Ignored transient WebSocket HMR port error:', err.message);
    return;
  }
  console.error('Uncaught Exception:', err);
});

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// ==========================================
// 🛡️ QRIS CRYPTOGRAPHIC ANTI-TAMPER SHIELD
// ==========================================
const AUTHENTIC_QRIS_PATH = path.join(process.cwd(), 'public/assets/aistudio/WhatsApp_Image_2026-06-27_at_00.36.32__1__6d412505.jpeg');
const AUTHENTIC_QRIS_BUFFER: Buffer = fs.existsSync(AUTHENTIC_QRIS_PATH)
  ? fs.readFileSync(AUTHENTIC_QRIS_PATH)
  : (fs.existsSync(path.join(process.cwd(), 'public/qris-gm.jpg')) ? fs.readFileSync(path.join(process.cwd(), 'public/qris-gm.jpg')) : Buffer.alloc(0));
const AUTHENTIC_QRIS_SHA256 = '6d4125058282530ba2bc499e0c3cf204370d3cfe5343aa0932e856f554c77205';

// Verify and self-heal disk assets against cryptographic SHA-256 hash
function verifyAndHealQrisAssets() {
  try {
    const targets = [
      path.join(process.cwd(), 'public/qris-gm.jpg'),
      path.join(process.cwd(), 'public/original_qris_material_jaya.jpg'),
      path.join(process.cwd(), 'src/assets/images/qris-gm.jpg'),
      path.join(process.cwd(), 'src/assets/images/original_qris_material_jaya.jpg'),
    ];
    for (const target of targets) {
      let needsRewrite = false;
      if (!fs.existsSync(target)) {
        needsRewrite = true;
      } else {
        const fileBuf = fs.readFileSync(target);
        const hash = crypto.createHash('sha256').update(fileBuf).digest('hex');
        if (hash !== AUTHENTIC_QRIS_SHA256) {
          console.warn(`🛡️ Security: QRIS tampering detected on ${target}! Restoring official Material Jaya QRIS.`);
          needsRewrite = true;
        }
      }
      if (needsRewrite && AUTHENTIC_QRIS_BUFFER.length > 0) {
        fs.writeFileSync(target, AUTHENTIC_QRIS_BUFFER);
      }
    }
  } catch (err) {
    console.error('Error verifying QRIS integrity:', err);
  }
}
verifyAndHealQrisAssets();

// Anti-tamper protected route for QRIS image:
// Serves verified in-memory buffer with immutable cache, SHA-256 ETag, and strict security headers
app.get(['/qris-gm.jpg', '/original_qris_material_jaya.jpg'], (req, res) => {
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('ETag', `"${AUTHENTIC_QRIS_SHA256}"`);
  res.setHeader('X-QRIS-Integrity', 'Verified-MATERIAL-JAYA-NMID-ID1022215501324');
  if (req.headers['if-none-match'] === `"${AUTHENTIC_QRIS_SHA256}"`) {
    return res.status(304).end();
  }
  return res.status(200).send(AUTHENTIC_QRIS_BUFFER);
});

// Explicitly reject any HTTP modification attempts (POST/PUT/DELETE/PATCH) on the QRIS image
app.all(['/qris-gm.jpg', '/original_qris_material_jaya.jpg'], (req, res) => {
  res.status(405).json({
    error: 'Method Not Allowed',
    message: 'The official QRIS image is cryptographically locked and cannot be modified.'
  });
});

app.use(express.static(path.join(process.cwd(), 'public')));

// Security headers & safe CORS middleware
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  // Hardened Security Headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Input Sanitization Helper against Stored XSS
function sanitizeText(val: any, maxLen = 3000): string {
  if (val === undefined || val === null) return '';
  return String(val)
    .slice(0, maxLen)
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+\s*=/gi, '')
    .trim();
}

// Whitelist validator for external Webhooks to prevent SSRF (Server-Side Request Forgery)
function isSafeGoogleScriptWebhookUrl(urlStr: string): boolean {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'script.google.com' ||
      host === 'script.googleusercontent.com' ||
      host.endsWith('.google.com')
    );
  } catch {
    return false;
  }
}

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// --- AUTHENTICATION & SECURITY ENDPOINTS (TAHAP 1 & 2) ---
app.get('/admin', (_req, res) => res.redirect('/login/admin'));
app.post('/api/auth/login', loginHandler);
app.get('/api/auth/me', requireAuth, meHandler);
app.post('/api/auth/adminshp/update-password', requireRole('admin'), async (req, res) => {
  const { slot, password } = req.body;
  if (!slot || !password) {
    return res.status(400).json({ error: 'Slot dan password wajib diisi!' });
  }
  try {
    const bcrypt = (await import('bcryptjs')).default;
    const hash = bcrypt.hashSync(password.trim(), 10);
    saveAuthOverride(slot, hash);
    res.json({ success: true, message: `Password ${slot} berhasil diperbarui di server` });
  } catch (err) {
    res.status(500).json({ error: 'Gagal memperbarui password' });
  }
});

app.get('/api/stats', requireAuth, (req, res, next) => {
  req.url = '/dashboard/stats';
  app._router.handle(req, res, next);
});

// Path to JSON database
const DB_DIR = path.join(process.cwd(), 'src', 'data');
const DB_PATH = path.join(DB_DIR, 'db.json');

function isDummyOrder(o: any): boolean {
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

// Ensure database file exists
function initDatabase() {
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }

  if (!fs.existsSync(DB_PATH)) {
    const dbContent = {
      products: INITIAL_PRODUCTS,
      orders: [],
      shopee_orders: [],
      maps_reviews: []
    };

    fs.writeFileSync(DB_PATH, JSON.stringify(dbContent, null, 2), 'utf-8');
    console.log('Database initialized successfully in src/data/db.json');
  }
}

initDatabase();

// Load data helper
function readDatabase() {
  try {
    const data = fs.readFileSync(DB_PATH, 'utf-8');
    const parsed = JSON.parse(data);
    if (!parsed.shopee_orders) parsed.shopee_orders = [];
    if (!parsed.maps_reviews) parsed.maps_reviews = [];
    if (!parsed.deleted_orders) parsed.deleted_orders = [];
    if (!parsed.deleted_shopee_orders) parsed.deleted_shopee_orders = [];
    if (!parsed.deleted_maps_reviews) parsed.deleted_maps_reviews = [];

    if (Array.isArray(parsed.orders)) {
      const origLen = parsed.orders.length;
      parsed.orders = parsed.orders.filter((o: any) => !isDummyOrder(o));
      if (parsed.orders.length !== origLen) {
        fs.writeFileSync(DB_PATH, JSON.stringify(parsed, null, 2), 'utf-8');
      }
    } else {
      parsed.orders = [];
    }
    return parsed;
  } catch (error) {
    console.error('Error reading database:', error);
    return {
      products: INITIAL_PRODUCTS,
      orders: [],
      shopee_orders: [],
      maps_reviews: [],
      deleted_orders: [],
      deleted_shopee_orders: [],
      deleted_maps_reviews: []
    };
  }
}

// Write data helper
function writeDatabase(data: any) {
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
  } catch (error) {
    console.error('Error writing database:', error);
  }
}

// Server-side in-memory cache for Supabase queries to reduce egress & API overhead
const serverSupabaseCache = new Map<string, { timestamp: number; data: any[] }>();
const SERVER_CACHE_TTL_MS = 240000; // 240 seconds TTL (4 minutes) for aggressive egress reduction

// Real-time Egress Usage Tracker (Target: < 150 MB / day)
export const egressTracker = {
  getTodayDateStr(): string {
    return new Date().toISOString().split('T')[0];
  },
  state: {
    date: new Date().toISOString().split('T')[0],
    totalBytes: 0,
    queriesCount: 0,
    cacheHitsCount: 0,
    tables: {} as Record<string, { bytes: number; queries: number; cacheHits: number }>
  },
  record(table: string, bytes: number) {
    const today = this.getTodayDateStr();
    if (this.state.date !== today) {
      this.state.date = today;
      this.state.totalBytes = 0;
      this.state.queriesCount = 0;
      this.state.cacheHitsCount = 0;
      this.state.tables = {};
    }
    this.state.totalBytes += bytes;
    this.state.queriesCount++;
    if (!this.state.tables[table]) {
      this.state.tables[table] = { bytes: 0, queries: 0, cacheHits: 0 };
    }
    this.state.tables[table].bytes += bytes;
    this.state.tables[table].queries++;
  },
  recordHit(table: string) {
    const today = this.getTodayDateStr();
    if (this.state.date !== today) {
      this.state.date = today;
      this.state.totalBytes = 0;
      this.state.queriesCount = 0;
      this.state.cacheHitsCount = 0;
      this.state.tables = {};
    }
    this.state.cacheHitsCount++;
    if (!this.state.tables[table]) {
      this.state.tables[table] = { bytes: 0, queries: 0, cacheHits: 0 };
    }
    this.state.tables[table].cacheHits++;
  },
  getSummary() {
    const today = this.getTodayDateStr();
    if (this.state.date !== today) {
      this.state.date = today;
      this.state.totalBytes = 0;
      this.state.queriesCount = 0;
      this.state.cacheHitsCount = 0;
      this.state.tables = {};
    }
    const targetDailyMB = 150;
    const targetDailyBytes = targetDailyMB * 1024 * 1024;
    const usedMB = this.state.totalBytes / (1024 * 1024);
    const percentUsed = Math.min(100, Number(((this.state.totalBytes / targetDailyBytes) * 100).toFixed(2)));
    const totalRequests = this.state.queriesCount + this.state.cacheHitsCount;
    const cacheHitRate = totalRequests > 0 ? ((this.state.cacheHitsCount / totalRequests) * 100).toFixed(1) + '%' : '100%';

    let status = 'OPTIMAL (Sangat Aman)';
    if (percentUsed > 85) status = 'CRITICAL (Mendekati Batas 150MB)';
    else if (percentUsed > 60) status = 'WARNING (Waspada)';

    return {
      today: this.state.date,
      target_daily_mb: targetDailyMB,
      used_mb: Number(usedMB.toFixed(3)),
      remaining_mb: Number(Math.max(0, targetDailyMB - usedMB).toFixed(3)),
      percent_used: percentUsed,
      status,
      queries_today: this.state.queriesCount,
      cache_hits_today: this.state.cacheHitsCount,
      cache_hit_rate: cacheHitRate,
      breakdown: this.state.tables
    };
  }
};

function clearServerSupabaseCache(table?: string) {
  if (table) {
    for (const key of serverSupabaseCache.keys()) {
      if (key.startsWith(table + ':')) {
        serverSupabaseCache.delete(key);
      }
    }
  } else {
    serverSupabaseCache.clear();
  }
}

/**
 * Helper to fetch rows from Supabase with smart incremental synchronization,
 * memory caching, column filtering, and fallback pagination.
 */
async function fetchAllSupabaseRows<T = any>(
  client: any,
  table: string,
  orderBy: string = 'created_at',
  ascending: boolean = false,
  forceRefresh: boolean = false,
  limit: number = 50000,
  selectColumns: string = '*'
): Promise<T[]> {
  if (!client || serverSupabaseFailed) return [];

  const maxRows = Math.max(1, Math.min(limit, 50000));
  const cacheKey = `${table}:${orderBy}:${ascending}:${maxRows}:${selectColumns}`;
  const cached = serverSupabaseCache.get(cacheKey);
  const now = Date.now();

  // 1. In-memory cache hit: 0 egress!
  if (!forceRefresh && cached && (now - cached.timestamp < SERVER_CACHE_TTL_MS)) {
    egressTracker.recordHit(table);
    return cached.data as T[];
  }

  // 2. Incremental delta sync: If cached data exists, only fetch records updated since last fetch
  if (!forceRefresh && cached && cached.data.length > 0) {
    try {
      const lastIso = new Date(cached.timestamp - 30000).toISOString(); // 30s grace window
      let deltaQuery = client.from(table).select(selectColumns);
      
      // Try updated_at first, fallback to created_at
      const timeCol = (table === 'maps_orders' || table === 'report_maps') ? 'updated_at' : 'created_at';
      deltaQuery = deltaQuery.gte(timeCol, lastIso).order(timeCol, { ascending: false }).limit(200);

      const { data: deltaRows, error: deltaErr } = await deltaQuery;
      if (!deltaErr && Array.isArray(deltaRows)) {
        const deltaBytes = Buffer.byteLength(JSON.stringify(deltaRows || []));
        egressTracker.record(table, deltaBytes);

        if (deltaRows.length === 0) {
          // No records changed! Update timestamp and return cached data with 0 delta transfer
          serverSupabaseCache.set(cacheKey, { timestamp: Date.now(), data: cached.data });
          return cached.data as T[];
        }

        // Merge delta
        const map = new Map<string, any>();
        for (const it of cached.data) if (it && it.id) map.set(it.id, it);
        for (const it of deltaRows) if (it && it.id) map.set(it.id, it);
        const merged = Array.from(map.values());

        serverSupabaseCache.set(cacheKey, { timestamp: Date.now(), data: merged });
        return merged as T[];
      }
    } catch (deltaErr) {
      console.warn(`Server delta sync fallback for ${table}:`, deltaErr);
    }
  }

  // 3. Full Snapshot (Cold start only)
  let allRows: T[] = [];
  let page = 0;
  const pageSize = Math.min(1000, maxRows); // 1000 rows per chunk
  let hasMore = true;

  while (hasMore && allRows.length < maxRows) {
    const from = page * pageSize;
    const fetchSize = Math.min(pageSize, maxRows - allRows.length);
    const to = from + fetchSize - 1;
    let query = client.from(table).select(selectColumns);
    if (orderBy) {
      query = query.order(orderBy, { ascending });
    }
    try {
      const { data, error } = await query.range(from, to);

      if (error) {
        if (isSupabaseQuotaError(error)) {
          if (!serverSupabaseFailed) {
            console.warn('📦 Server: Supabase egress quota exceeded / project restricted. Seamlessly switching to local JSON database.');
          }
          serverSupabaseFailed = true;
        }
        return cached ? (cached.data as T[]) : [];
      }

      if (data && data.length > 0) {
        const chunkBytes = Buffer.byteLength(JSON.stringify(data || []));
        egressTracker.record(table, chunkBytes);

        allRows = allRows.concat(data as T[]);
        if (data.length < fetchSize || allRows.length >= maxRows) {
          hasMore = false;
        } else {
          page++;
        }
      } else {
        hasMore = false;
      }
    } catch (fetchErr: any) {
      if (isSupabaseQuotaError(fetchErr)) {
        serverSupabaseFailed = true;
      }
      return cached ? (cached.data as T[]) : [];
    }
  }

  serverSupabaseCache.set(cacheKey, { timestamp: Date.now(), data: allRows });
  return allRows;
}

// --- API ROUTES ---

// Helper to query Supabase with fallback table names on server
async function fetchServerSupabaseWithFallback<T = any>(
  client: any,
  primaryTable: string,
  fallbackTable: string,
  orderBy: string = 'created_at',
  ascending: boolean = false,
  forceRefresh: boolean = false,
  limit: number = 50000,
  selectColumns: string = '*'
): Promise<T[]> {
  if (!client || serverSupabaseFailed) return [];

  try {
    const data = await fetchAllSupabaseRows<T>(client, primaryTable, orderBy, ascending, forceRefresh, limit, selectColumns);
    if (data && data.length > 0) return data;
  } catch (err: any) {
    if (isSupabaseQuotaError(err)) {
      serverSupabaseFailed = true;
      return [];
    }
  }

  if (fallbackTable && fallbackTable !== primaryTable) {
    try {
      const data = await fetchAllSupabaseRows<T>(client, fallbackTable, orderBy, ascending, forceRefresh, limit, selectColumns);
      if (data && data.length > 0) return data;
    } catch (err: any) {
      if (isSupabaseQuotaError(err)) {
        serverSupabaseFailed = true;
      }
    }
  }

  return [];
}

// 1. PRODUCTS API (Synced with Catalog Supabase reonysrsoaepzykwwfzw bucket 'katalog-image' + local db.json)
const CATALOG_SUPABASE_URL = process.env.VITE_CATALOG_SUPABASE_URL || 'https://reonysrsoaepzykwwfzw.supabase.co';
const CATALOG_SUPABASE_ANON_KEY = process.env.VITE_CATALOG_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJlb255c3Jzb2FlcHp5a3d3Znp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIzNzMyODIsImV4cCI6MjA5Nzk0OTI4Mn0.QABSWa2rmMrfLAgM88H2ELC4qZIEd33x76cZF8MgBVM';
const CATALOG_BUCKET_NAME = 'katalog-image';
const CATALOG_MANIFEST_FILE = 'catalog-products.json';
const WORKER_SHEET_CONFIG_FILE = 'worker-sheet-config.json';

interface WorkerSheetConfig {
  sheetUrl: string;
  minWibDate: string;
  autoCreateMissing: boolean;
  autoCreateMinWibDate: string;
  lastSyncedAt: string | null;
}

const WORKER_AUTO_SYNC_INTERVAL_MS = 30000;
let lastAutoWorkerSyncMs = 0;
let lastWorkerChangesAt = 0;
let autoWorkerSyncInFlight: ReturnType<typeof runAutoWorkerSync> | undefined;
let lastSheetAssignments: ReturnType<typeof snapshotAssignments> | undefined;
let workerSheetLock = Promise.resolve();

function withWorkerSheetLock<T>(operation: () => Promise<T>): Promise<T> {
  const next = workerSheetLock.then(operation);
  workerSheetLock = next.then(() => undefined, () => undefined);
  return next;
}

const serverCatalogSupabase = createClient(CATALOG_SUPABASE_URL, CATALOG_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});

async function loadWorkerSheetConfig(): Promise<WorkerSheetConfig> {
  const db = readDatabase();
  const localCfg = db.worker_sheet_config || {};
  const envSheetUrl = (process.env.WORKER_BOT_SHEET_URL || process.env.WORKER_SHEET_URL || '').trim();
  const baseCfg: WorkerSheetConfig = {
    sheetUrl: String(localCfg.sheetUrl || envSheetUrl || '').trim(),
    minWibDate: typeof localCfg.minWibDate === 'string' ? localCfg.minWibDate.trim() : '',
    autoCreateMissing: localCfg.autoCreateMissing !== false,
    autoCreateMinWibDate:
      typeof localCfg.autoCreateMinWibDate === 'string'
        ? localCfg.autoCreateMinWibDate.trim()
        : DEFAULT_AUTO_CREATE_FROM_WIB,
    lastSyncedAt: localCfg.lastSyncedAt || null,
  };

  try {
    const { data: pubData } = serverCatalogSupabase.storage
      .from(CATALOG_BUCKET_NAME)
      .getPublicUrl(WORKER_SHEET_CONFIG_FILE);
    if (pubData?.publicUrl) {
      const resp = await fetch(`${pubData.publicUrl}?t=${Date.now()}`);
      if (resp.ok) {
        const cloudCfg = await resp.json();
        if (cloudCfg && typeof cloudCfg === 'object') {
          const merged: WorkerSheetConfig = {
            sheetUrl: String(cloudCfg.sheetUrl || baseCfg.sheetUrl || '').trim(),
            minWibDate: typeof cloudCfg.minWibDate === 'string' ? cloudCfg.minWibDate.trim() : baseCfg.minWibDate,
            autoCreateMissing:
              cloudCfg.autoCreateMissing !== undefined ? Boolean(cloudCfg.autoCreateMissing) : baseCfg.autoCreateMissing,
            autoCreateMinWibDate:
              typeof cloudCfg.autoCreateMinWibDate === 'string'
                ? cloudCfg.autoCreateMinWibDate.trim()
                : baseCfg.autoCreateMinWibDate,
            lastSyncedAt: cloudCfg.lastSyncedAt || baseCfg.lastSyncedAt || null,
          };
          if (merged.sheetUrl && merged.sheetUrl !== localCfg.sheetUrl) {
            db.worker_sheet_config = merged;
            writeDatabase(db);
          }
          return merged;
        }
      }
    }
  } catch {}
  return baseCfg;
}

async function saveWorkerSheetConfig(patch: Partial<WorkerSheetConfig>): Promise<WorkerSheetConfig> {
  const db = readDatabase();
  const prev = await loadWorkerSheetConfig().catch(() => ({
    sheetUrl: '',
    minWibDate: '',
    autoCreateMissing: true,
    autoCreateMinWibDate: DEFAULT_AUTO_CREATE_FROM_WIB,
    lastSyncedAt: null,
  }));
  const next: WorkerSheetConfig = {
    sheetUrl: patch.sheetUrl !== undefined ? String(patch.sheetUrl || '').trim() : prev.sheetUrl,
    minWibDate: patch.minWibDate !== undefined ? String(patch.minWibDate || '').trim() : prev.minWibDate,
    autoCreateMissing: patch.autoCreateMissing !== undefined ? Boolean(patch.autoCreateMissing) : prev.autoCreateMissing,
    autoCreateMinWibDate:
      patch.autoCreateMinWibDate !== undefined
        ? String(patch.autoCreateMinWibDate || '').trim()
        : prev.autoCreateMinWibDate,
    lastSyncedAt: patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : prev.lastSyncedAt,
  };
  db.worker_sheet_config = next;
  writeDatabase(db);
  try {
    await serverCatalogSupabase.storage
      .from(CATALOG_BUCKET_NAME)
      .upload(WORKER_SHEET_CONFIG_FILE, Buffer.from(JSON.stringify(next, null, 2)), {
        contentType: 'application/json',
        cacheControl: '0',
        upsert: true,
      });
  } catch (err) {
    console.warn('Server failed to persist worker-sheet-config.json to catalog storage:', err);
  }
  return next;
}

const CATALOG_CACHE_TTL_MS = 60000;
let cachedCatalogProducts: { timestamp: number; data: Product[] } | null = null;

async function loadCatalogProducts(forceRefresh = false): Promise<Product[]> {
  const now = Date.now();
  if (!forceRefresh && cachedCatalogProducts && now - cachedCatalogProducts.timestamp < CATALOG_CACHE_TTL_MS) {
    return cachedCatalogProducts.data;
  }

  try {
    const { data: pubData } = serverCatalogSupabase.storage
      .from(CATALOG_BUCKET_NAME)
      .getPublicUrl(CATALOG_MANIFEST_FILE);
    if (pubData?.publicUrl) {
      const resp = await fetch(`${pubData.publicUrl}?t=${Date.now()}`);
      if (resp.ok) {
        const cloudProducts = await resp.json();
        if (Array.isArray(cloudProducts) && cloudProducts.length > 0) {
          const db = readDatabase();
          db.products = cloudProducts;
          writeDatabase(db);
          cachedCatalogProducts = { timestamp: Date.now(), data: cloudProducts };
          return cloudProducts;
        }
      }
    }
  } catch {}

  const db = readDatabase();
  const localProducts = Array.isArray(db.products) && db.products.length > 0 ? db.products : INITIAL_PRODUCTS;
  cachedCatalogProducts = { timestamp: Date.now(), data: localProducts };
  return localProducts;
}

async function syncServerProductsToCatalogSupabase(products: Product[]) {
  cachedCatalogProducts = { timestamp: Date.now(), data: products };
  try {
    await serverCatalogSupabase.storage
      .from(CATALOG_BUCKET_NAME)
      .upload(CATALOG_MANIFEST_FILE, Buffer.from(JSON.stringify(products, null, 2)), {
        contentType: 'application/json',
        cacheControl: '0',
        upsert: true
      });
  } catch (err) {
    console.warn('Server failed to sync catalog-products.json to Supabase Storage:', err);
  }
  try {
    await serverCatalogSupabase.from('products').upsert(products, { onConflict: 'id' });
  } catch {}
}

app.get('/api/products', async (req, res) => {
  const products = await loadCatalogProducts(req.query.refresh === 'true');
  res.json(products);
});

app.post('/api/products', requireAuth, async (req, res) => {
  const slugId = req.body.id || (req.body.name
    ? String(req.body.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) + '-' + Date.now().toString().slice(-4)
    : 'prod-' + Date.now());

  const newProduct: Product = {
    id: slugId,
    name: req.body.name || 'Produk Baru',
    name_en: req.body.name_en || 'New Product',
    description: req.body.description || '',
    description_en: req.body.description_en || '',
    price: Number(req.body.price) || 0,
    image_url: req.body.image_url || INITIAL_PRODUCTS[0].image_url,
    whatsapp_number: req.body.whatsapp_number || '+6285921095666',
    target_type: req.body.target_type || 'link',
    created_at: new Date().toISOString()
  };

  const db = readDatabase();
  if (!db.products) db.products = [];
  const existingIdx = db.products.findIndex((p: Product) => p.id === newProduct.id);
  if (existingIdx !== -1) {
    db.products[existingIdx] = newProduct;
  } else {
    db.products.push(newProduct);
  }
  writeDatabase(db);
  await syncServerProductsToCatalogSupabase(db.products);
  res.status(201).json(newProduct);
});

app.put('/api/products/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  const db = readDatabase();
  if (!db.products) db.products = [...INITIAL_PRODUCTS];
  const index = db.products.findIndex((p: Product) => p.id === id);

  if (index !== -1) {
    db.products[index] = {
      ...db.products[index],
      name: req.body.name || db.products[index].name,
      name_en: req.body.name_en || db.products[index].name_en,
      description: req.body.description !== undefined ? req.body.description : db.products[index].description,
      description_en: req.body.description_en !== undefined ? req.body.description_en : db.products[index].description_en,
      price: req.body.price !== undefined ? Number(req.body.price) : db.products[index].price,
      image_url: req.body.image_url || db.products[index].image_url,
      whatsapp_number: req.body.whatsapp_number || db.products[index].whatsapp_number,
      target_type: req.body.target_type !== undefined ? req.body.target_type : db.products[index].target_type
    };
    writeDatabase(db);
    await syncServerProductsToCatalogSupabase(db.products);
    res.json(db.products[index]);
  } else {
    res.status(404).json({ error: 'Product not found' });
  }
});

app.delete('/api/products/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  const db = readDatabase();
  const initialLength = db.products.length;
  db.products = db.products.filter((p: Product) => p.id !== id);

  if (db.products.length < initialLength) {
    writeDatabase(db);
    await syncServerProductsToCatalogSupabase(db.products);
    res.json({ success: true, message: 'Product deleted' });
  } else {
    res.status(404).json({ error: 'Product not found' });
  }
});

// 1.5 HERO STATS CMS API (Synced with Catalog Supabase reonysrsoaepzykwwfzw bucket 'katalog-image/hero-stats.json' + local db.json)
const HERO_STATS_MANIFEST_FILE = 'hero-stats.json';
const DEFAULT_SERVER_HERO_STATS = {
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

app.get('/api/hero-stats', async (req, res) => {
  try {
    const { data: pubData } = serverCatalogSupabase.storage
      .from(CATALOG_BUCKET_NAME)
      .getPublicUrl(HERO_STATS_MANIFEST_FILE);
    if (pubData?.publicUrl) {
      const resp = await fetch(`${pubData.publicUrl}?t=${Date.now()}`);
      if (resp.ok) {
        const cloudStats = await resp.json();
        if (cloudStats && typeof cloudStats === 'object' && cloudStats.deliveryValue) {
          const db = readDatabase();
          db.hero_stats = { ...DEFAULT_SERVER_HERO_STATS, ...cloudStats };
          writeDatabase(db);
          return res.json(db.hero_stats);
        }
      }
    }
  } catch {}

  const db = readDatabase();
  res.json(db.hero_stats || DEFAULT_SERVER_HERO_STATS);
});

app.put('/api/hero-stats', requireAuth, async (req, res) => {
  const db = readDatabase();
  const updated = {
    ...DEFAULT_SERVER_HERO_STATS,
    ...(db.hero_stats || {}),
    ...(req.body || {}),
    updated_at: new Date().toISOString()
  };
  db.hero_stats = updated;
  writeDatabase(db);

  try {
    await serverCatalogSupabase.storage
      .from(CATALOG_BUCKET_NAME)
      .upload(HERO_STATS_MANIFEST_FILE, Buffer.from(JSON.stringify(updated, null, 2)), {
        contentType: 'application/json',
        cacheControl: '0',
        upsert: true
      });
  } catch (err) {
    console.warn('Server failed to sync hero-stats.json to Supabase Storage:', err);
  }

  res.json(updated);
});

// 2. ORDERS API (Synced with Supabase private storage gm-agency-sync, orders table if present, & local db.json)
const webOrdersStore = createWebOrdersStore(
  createSupabaseWebOrderAdapter({
    readDatabase,
    writeDatabase,
  })
);

app.get('/api/orders', requireAuth, async (req, res) => {
  try {
    const sortedOrders = await webOrdersStore.listOrders();
    res.json(sortedOrders);
  } catch (err: any) {
    console.error('Failed to fetch web orders:', err);
    res.status(500).json({ error: err?.message || 'Gagal memuat daftar pesanan web.' });
  }
});

app.post('/api/orders', async (req, res) => {
  try {
    const { buyer_name, phone_number, product_id, product_name, quantity } = req.body || {};
    if (!String(buyer_name || '').trim() || !String(phone_number || '').trim()) {
      return res.status(400).json({ error: 'Nama lengkap dan nomor WhatsApp wajib diisi.' });
    }
    if (Number(quantity) < 1) {
      return res.status(400).json({ error: 'Jumlah pesanan minimal 1.' });
    }

    const catalogProducts = await loadCatalogProducts();
    const matchedProduct =
      catalogProducts.find((p) => p.id === String(product_id || '').trim()) ||
      catalogProducts.find(
        (p) => p.name.toLowerCase().trim() === String(product_name || '').toLowerCase().trim()
      );
    const routing = classifyWebCheckoutTarget(
      matchedProduct?.id || String(product_id || ''),
      matchedProduct?.name || String(product_name || '')
    );

    if (routing.destination === 'maps_orders' && routing.reviewType) {
      const { mapsOrder, invoiceOrder } = buildReviewOrderFromWebCheckout(
        req.body,
        catalogProducts,
        routing.reviewType
      );

      let insertedInSupabase = false;
      let lastSupabaseError: string | null = null;
      if (supabase && !serverSupabaseFailed) {
        for (const tbl of ['maps_orders', 'maps_order', 'maps_reviews']) {
          try {
            const { data, error } = await supabase
              .from(tbl)
              .insert([mapsOrder])
              .select()
              .single();
            if (!error && data) {
              clearServerSupabaseCache('maps_orders');
              clearServerSupabaseCache('maps_order');
              clearServerSupabaseCache('maps_reviews');
              insertedInSupabase = true;
              break;
            }
            if (error) {
              if (isSupabaseQuotaError(error)) {
                serverSupabaseFailed = true;
                break;
              }
              lastSupabaseError = error.message;
            }
          } catch (err: any) {
            if (isSupabaseQuotaError(err)) {
              serverSupabaseFailed = true;
              break;
            }
            lastSupabaseError = err?.message || String(err);
          }
        }
      }

      if (!insertedInSupabase) {
        if (supabase && !serverSupabaseFailed && lastSupabaseError) {
          throw new Error(`Gagal menyimpan pesanan review ke server: ${lastSupabaseError}`);
        }
        const db = readDatabase();
        if (!db.maps_orders) db.maps_orders = db.maps_reviews ? [...db.maps_reviews] : [];
        db.maps_orders.push({ ...mapsOrder, order_kind: 'REVIEW' });
        if (db.maps_reviews) db.maps_reviews.push({ ...mapsOrder, order_kind: 'REVIEW' });
        writeDatabase(db);
      }

      return res.status(201).json(invoiceOrder);
    }

    if (routing.destination === 'shopee_orders' && routing.shopeeOrderType) {
      const { shopeeOrder, invoiceOrder } = buildShopeeOrderFromWebCheckout(
        req.body,
        catalogProducts,
        routing.shopeeOrderType,
        routing.serviceType || (routing.shopeeOrderType === 'SPAM_WA' ? 'call & chat' : 'report sosmed')
      );

      let insertedInSupabase = false;
      let lastSupabaseError: string | null = null;
      if (supabase && !serverSupabaseFailed) {
        for (const tbl of ['shopee_orders', 'shopee-orders']) {
          try {
            const { data, error } = await supabase
              .from(tbl)
              .insert([shopeeOrder])
              .select()
              .single();
            if (!error && data) {
              clearServerSupabaseCache('shopee_orders');
              clearServerSupabaseCache('shopee-orders');
              insertedInSupabase = true;
              break;
            }
            if (error) {
              if (isSupabaseQuotaError(error)) {
                serverSupabaseFailed = true;
                break;
              }
              lastSupabaseError = error.message;
            }
          } catch (err: any) {
            if (isSupabaseQuotaError(err)) {
              serverSupabaseFailed = true;
              break;
            }
            lastSupabaseError = err?.message || String(err);
          }
        }
      }

      if (!insertedInSupabase) {
        if (supabase && !serverSupabaseFailed && lastSupabaseError) {
          throw new Error(`Gagal menyimpan pesanan WA/Sosmed ke server: ${lastSupabaseError}`);
        }
        const db = readDatabase();
        if (!db.shopee_orders) db.shopee_orders = [];
        db.shopee_orders.push(shopeeOrder);
        writeDatabase(db);
      }

      return res.status(201).json(invoiceOrder);
    }

    if (routing.destination === 'report_maps') {
      const { reportMapOrder, invoiceOrder } = buildReportMapFromWebCheckout(
        req.body,
        catalogProducts,
        routing.serviceType || 'G_MAPS'
      );

      let insertedInSupabase = false;
      let lastSupabaseError: string | null = null;
      if (supabase && !serverSupabaseFailed) {
        try {
          const { data, error } = await supabase
            .from('report_maps')
            .insert([reportMapOrder])
            .select()
            .single();
          if (!error && data) {
            clearServerSupabaseCache('report_maps');
            insertedInSupabase = true;
          } else if (error) {
            if (isSupabaseQuotaError(error)) {
              serverSupabaseFailed = true;
            } else {
              lastSupabaseError = error.message;
            }
          }
        } catch (err: any) {
          if (isSupabaseQuotaError(err)) {
            serverSupabaseFailed = true;
          } else {
            lastSupabaseError = err?.message || String(err);
          }
        }
      }

      if (!insertedInSupabase) {
        if (supabase && !serverSupabaseFailed && lastSupabaseError) {
          throw new Error(`Gagal menyimpan pesanan Report Maps ke server: ${lastSupabaseError}`);
        }
        const db = readDatabase();
        if (!db.report_maps) db.report_maps = [];
        db.report_maps.push(reportMapOrder);
        writeDatabase(db);
      }

      return res.status(201).json(invoiceOrder);
    }

    const { order } = await webOrdersStore.createOrder(
      { ...req.body, created_by: 'From Web' },
      catalogProducts,
      { allowCustomStatus: false }
    );
    res.status(201).json(order);
  } catch (err: any) {
    console.error('Failed to create web order:', err);
    res.status(500).json({ error: err?.message || 'Gagal menyimpan pesanan web.' });
  }
});

app.put('/api/orders/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!id || typeof id !== 'string' || !id.trim() || id === 'undefined' || id === 'null') {
    return res.status(400).json({ error: 'Invalid ID' });
  }
  try {
    const updated = await webOrdersStore.updateOrder(id, req.body || {});
    res.json(updated);
  } catch (err: any) {
    console.error('Failed to update web order:', err);
    res.status(500).json({ error: err?.message || 'Gagal memperbarui pesanan web.' });
  }
});

app.delete('/api/orders/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!id || typeof id !== 'string' || !id.trim() || id === 'undefined' || id === 'null') {
    return res.status(400).json({ error: 'Invalid ID' });
  }
  try {
    await webOrdersStore.deleteOrder(id);
    res.json({ success: true, message: 'Order deleted and blacklisted' });
  } catch (err: any) {
    console.error('Failed to delete web order:', err);
    res.status(500).json({ error: err?.message || 'Gagal menghapus pesanan web.' });
  }
});

// --- SHOPEE ORDERS API ---
app.get('/api/shopee_orders', async (req, res) => {
  const limit = Number(req.query.limit) || 50000;
  const forceRefresh = req.query.refresh === 'true';
  const db = readDatabase();
  const deletedShopee = db.deleted_shopee_orders || [];

  const ensureFormattedText = (o: any) => {
    if (!o.formatted_text || o.formatted_text === 'undefined' || o.formatted_text === 'null') {
      const isSpam = o.order_type === 'SPAM_WA';
      o.formatted_text = isSpam
        ? `Nama St : ${o.store_name || '-'}\nNama Cust : ${o.buyer_name || '-'}\nNomer Target :${o.target_link || '-'}\nSlot : ${o.quantity || 1}\nOrder : ${o.service_type || '-'}\nFormat Chat : ${o.notes || '-'}`
        : `Nama St : ${o.store_name || '-'}\nNama Cust : ${o.buyer_name || '-'}\nJenis Jasa : ${o.service_type || '-'}\nSlot : ${o.quantity || 1}\nLink Target : \n${o.target_link || '-'}\n\nAlasan : ${o.notes || '-'}`;
    }
    return o;
  };

  if (supabase && !serverSupabaseFailed) {
    const shopeeCols = 'id,order_type,store_name,buyer_name,service_type,quantity,target_link,notes,formatted_text,worker_id,work_order,status,created_by,created_at';
    const data = await fetchServerSupabaseWithFallback(supabase, 'shopee_orders', 'shopee-orders', 'created_at', false, forceRefresh, limit, shopeeCols);
    if (data && data.length > 0) {
      const filtered = data
        .filter((o: any) => o.created_by !== '__DELETED__' && !deletedShopee.includes(o.id))
        .map(ensureFormattedText);
      return res.json(filtered);
    }
  }

  const filteredLocal = (db.shopee_orders || [])
    .filter((o: any) => o.created_by !== '__DELETED__' && !deletedShopee.includes(o.id))
    .map(ensureFormattedText);
  res.json(filteredLocal);
});

app.post('/api/shopee_orders', requireAuth, async (req: any, res) => {
  let finalCreator = req.body.created_by?.trim() ? getSlotIndicatorName(req.body.created_by) : '';
  const authInputer = req.user?.inputer || (req.user?.slot ? getSlotIndicatorName(req.user.slot) : (req.user?.role === 'admin' ? 'owner' : ''));
  if (authInputer && authInputer !== 'adminshp') {
    finalCreator = authInputer;
  } else if (!finalCreator) {
    finalCreator = authInputer || 'owner';
  }

  console.log('⚡ [BACKEND API] POST /api/shopee_orders:', {
    reqUser: req.user,
    bodyCreatedBy: req.body.created_by,
    resolvedFinalCreator: finalCreator
  });

  const newOrder = {
    id: req.body.id || ('shp-' + Date.now().toString().slice(-6)),
    ...req.body,
    created_by: finalCreator,
    created_at: req.body.created_at || new Date().toISOString()
  };

  if (supabase && !serverSupabaseFailed) {
    for (const tbl of ['shopee_orders', 'shopee-orders']) {
      try {
        const { data, error } = await supabase
          .from(tbl)
          .insert([newOrder])
          .select()
          .single();
        if (!error && data) {
          clearServerSupabaseCache(tbl);
          return res.status(201).json(data);
        }
      } catch {}
    }
  }

  const db = readDatabase();
  if (!db.shopee_orders) db.shopee_orders = [];
  db.shopee_orders.push(newOrder);
  writeDatabase(db);
  res.status(201).json(newOrder);
});

app.put('/api/shopee_orders/:id', requireAuth, async (req, res) => {
  const { id } = req.params;

  if (supabase && !serverSupabaseFailed) {
    for (const tbl of ['shopee_orders', 'shopee-orders']) {
      try {
        const { data, error } = await supabase
          .from(tbl)
          .update(req.body)
          .eq('id', id)
          .select()
          .single();
        if (!error && data) {
          clearServerSupabaseCache(tbl);
          return res.json(data);
        }
      } catch {}
    }
  }

  const db = readDatabase();
  const idx = (db.shopee_orders || []).findIndex((o: any) => o.id === id);
  if (idx !== -1) {
    db.shopee_orders[idx] = {
      ...db.shopee_orders[idx],
      ...req.body
    };
    writeDatabase(db);
    res.json(db.shopee_orders[idx]);
  } else {
    const newEntry = {
      id,
      ...req.body
    };
    if (!db.shopee_orders) db.shopee_orders = [];
    db.shopee_orders.push(newEntry);
    writeDatabase(db);
    res.json(newEntry);
  }
});

app.delete('/api/shopee_orders/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!id || typeof id !== 'string' || !id.trim() || id === 'undefined' || id === 'null') {
    return res.status(400).json({ error: 'Invalid ID' });
  }
  const cleanId = id.trim();

  if (supabase && !serverSupabaseFailed) {
    for (const tbl of ['shopee_orders', 'shopee-orders']) {
      try {
        await supabase
          .from(tbl)
          .delete()
          .eq('id', cleanId);
        clearServerSupabaseCache(tbl);
      } catch {}
    }
  }

  const db = readDatabase();
  
  if (!db.deleted_shopee_orders) db.deleted_shopee_orders = [];
  if (!db.deleted_shopee_orders.includes(cleanId)) {
    db.deleted_shopee_orders.push(cleanId);
  }

  db.shopee_orders = (db.shopee_orders || []).filter((o: any) => o.id !== cleanId);
  writeDatabase(db);

  res.json({ success: true, message: 'Shopee order deleted and blacklisted' });
});

// Helper for robust reviewer_accounts parsing in server
function parseServerReviewerAccounts(input: any): string[] {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input
      .map((a: any) => (typeof a === 'string' ? a.trim() : (a && (a.name || a.account)) ? String(a.name || a.account).trim() : String(a).trim()))
      .filter((a: string) => a.length > 0 && a !== '[object Object]');
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed || trimmed === '[]' || trimmed === '{}') return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parseServerReviewerAccounts(parsed);
      if (typeof parsed === 'string') return parseServerReviewerAccounts(parsed);
    } catch {}
    if ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('{') && trimmed.endsWith('}'))) {
      const inner = trimmed.slice(1, -1).trim();
      if (!inner) return [];
      const items = inner.split(',').map(s => s.trim().replace(/^["']|["']$/g, ''));
      return items.filter(s => s.length > 0);
    }
    if (trimmed.includes(',') || trimmed.includes('\n')) {
      return trimmed.split(/[\n,]+/).map(s => s.trim().replace(/^["']|["']$/g, '')).filter(s => s.length > 0);
    }
    return [trimmed.replace(/^["']|["']$/g, '')];
  }
  return [];
}

// --- MAPS ORDERS / MAPS REVIEWS API (Targeting 'maps_orders' table) ---
const handleGetMapsOrders = async (req: any, res: any) => {
  const limit = Number(req.query.limit) || 50000;
  const forceRefresh = req.query.refresh === 'true';
  const db = readDatabase();
  const deletedMaps = db.deleted_maps_reviews || db.deleted_maps_orders || [];

  if (supabase && !serverSupabaseFailed) {
    const mapsCols = 'id,client_name,store_name,maps_link,review_type,target_count,reviewer_accounts,notes,proof_link,status,payment_status,created_by,created_at,updated_at';
    const data = await fetchServerSupabaseWithFallback(supabase, 'maps_orders', 'maps_order', 'created_at', false, forceRefresh, limit, mapsCols);
    if (data && data.length > 0) {
      const normalized = data.map((item: any) => ({
        ...item,
        order_kind: item.order_kind || (item.id && String(item.id).startsWith('rep-') ? 'REPORT' : 'REVIEW'),
        reviewer_accounts: parseServerReviewerAccounts(item.reviewer_accounts)
      }));
      const filtered = normalized.filter((o: any) => o.created_by !== '__DELETED__' && !deletedMaps.includes(o.id));
      return res.json(filtered);
    }
  }

  const localList = db.maps_orders || db.maps_reviews || [];
  const filteredLocal = localList
    .filter((o: any) => o.created_by !== '__DELETED__' && !deletedMaps.includes(o.id))
    .map((o: any) => ({
      ...o,
      order_kind: o.order_kind || (o.id && String(o.id).startsWith('rep-') ? 'REPORT' : 'REVIEW'),
      reviewer_accounts: parseServerReviewerAccounts(o.reviewer_accounts)
    }));
  res.json(filteredLocal);
};

app.get('/api/maps_orders', handleGetMapsOrders);
app.get('/api/maps_reviews', handleGetMapsOrders);

const handlePostMapsOrders = async (req: any, res: any) => {
  const cleanAccounts = parseServerReviewerAccounts(req.body.reviewer_accounts);
  const isReport = req.body.order_kind === 'REPORT' || (req.body.id && String(req.body.id).startsWith('rep-'));

  let finalCreator = req.body.created_by?.trim() ? getSlotIndicatorName(req.body.created_by) : '';
  const authInputer = req.user?.inputer || (req.user?.slot ? getSlotIndicatorName(req.user.slot) : (req.user?.role === 'admin' ? 'owner' : ''));
  if (authInputer && authInputer !== 'adminshp') {
    finalCreator = authInputer;
  } else if (!finalCreator) {
    finalCreator = authInputer || 'owner';
  }

  const newReview = {
    id: req.body.id || ((isReport ? 'rep-' : 'map-') + Date.now().toString().slice(-6)),
    ...req.body,
    created_by: finalCreator,
    order_kind: isReport ? 'REPORT' : 'REVIEW',
    reviewer_accounts: cleanAccounts,
    proof_link: req.body.proof_link || '',
    status: req.body.status || 'PENDING',
    payment_status: req.body.payment_status || (isReport ? 'UNPAID' : ''),
    created_at: req.body.created_at || new Date().toISOString()
  };

  if (supabase && !serverSupabaseFailed) {
    for (const tbl of ['maps_orders', 'maps_order', 'maps_reviews']) {
      try {
        let insertPayload: any = { ...newReview };
        // Delete order_kind since maps_orders table in Supabase doesn't have this column
        delete insertPayload.order_kind;
        let { data, error } = await supabase
          .from(tbl)
          .insert([insertPayload])
          .select()
          .single();
        if (error && error.message && (error.message.includes('order_kind') || error.code === 'PGRST204')) {
          delete insertPayload.order_kind;
          const retry = await supabase.from(tbl).insert([insertPayload]).select().single();
          data = retry.data;
          error = retry.error;
        }
        if (!error && data) {
          clearServerSupabaseCache(tbl);
          return res.status(201).json({
            ...data,
            order_kind: newReview.order_kind,
            reviewer_accounts: cleanAccounts
          });
        }
      } catch {}
    }
  }

  const db = readDatabase();
  if (!db.maps_orders) db.maps_orders = db.maps_reviews ? [...db.maps_reviews] : [];
  db.maps_orders.push(newReview);
  if (db.maps_reviews) db.maps_reviews.push(newReview);
  writeDatabase(db);
  res.status(201).json(newReview);
};

app.post('/api/maps_orders', requireAuth, handlePostMapsOrders);
app.post('/api/maps_reviews', requireAuth, handlePostMapsOrders);

const handlePutMapsOrders = async (req: any, res: any) => {
  const { id } = req.params;
  const reqAccounts = req.body.reviewer_accounts !== undefined ? parseServerReviewerAccounts(req.body.reviewer_accounts) : undefined;
  const updatePayload = { ...req.body };
  if (reqAccounts !== undefined) {
    updatePayload.reviewer_accounts = reqAccounts;
  }

  if (supabase && !serverSupabaseFailed) {
    for (const tbl of ['maps_orders', 'maps_order', 'maps_reviews']) {
      try {
        const payloadToSend = { ...updatePayload };
        // Delete order_kind to prevent PGRST204 schema error on maps_orders table
        delete payloadToSend.order_kind;
        const { data, error } = await supabase
          .from(tbl)
          .update(payloadToSend)
          .eq('id', id)
          .select()
          .single();
        if (!error && data) {
          clearServerSupabaseCache(tbl);
          let accounts = parseServerReviewerAccounts(data.reviewer_accounts);
          if (reqAccounts && reqAccounts.length > accounts.length) {
            accounts = reqAccounts;
          }
          return res.json({
            ...data,
            order_kind: updatePayload.order_kind || (String(id).startsWith('rep-') ? 'REPORT' : 'REVIEW'),
            reviewer_accounts: accounts
          });
        }
      } catch {}
    }
  }

  const db = readDatabase();
  const mapsList = db.maps_orders || db.maps_reviews || [];
  const idx = mapsList.findIndex((o: any) => o.id === id);
  if (idx !== -1) {
    mapsList[idx] = {
      ...mapsList[idx],
      ...updatePayload
    };
    db.maps_orders = mapsList;
    if (db.maps_reviews) db.maps_reviews = mapsList;
    writeDatabase(db);
    let accounts = parseServerReviewerAccounts(mapsList[idx].reviewer_accounts);
    if (reqAccounts && reqAccounts.length > accounts.length) {
      accounts = reqAccounts;
    }
    res.json({
      ...mapsList[idx],
      reviewer_accounts: accounts
    });
  } else {
    const newEntry = {
      id,
      ...updatePayload
    };
    if (!db.maps_orders) db.maps_orders = [];
    db.maps_orders.push(newEntry);
    if (db.maps_reviews) db.maps_reviews.push(newEntry);
    writeDatabase(db);
    res.json(newEntry);
  }
};

app.put('/api/maps_orders/:id', requireAuth, handlePutMapsOrders);
app.put('/api/maps_reviews/:id', requireAuth, handlePutMapsOrders);

const handleDeleteMapsOrders = async (req: any, res: any) => {
  const { id } = req.params;
  if (!id || typeof id !== 'string' || !id.trim() || id === 'undefined' || id === 'null') {
    return res.status(400).json({ error: 'Invalid ID' });
  }
  const cleanId = id.trim();

  if (supabase && !serverSupabaseFailed) {
    for (const tbl of ['maps_orders', 'maps_order', 'maps_reviews']) {
      try {
        const { error } = await supabase
          .from(tbl)
          .delete()
          .eq('id', cleanId);
        if (!error) {
          clearServerSupabaseCache(tbl);
        }
        if (isSupabaseQuotaError(error)) {
          serverSupabaseFailed = true;
        }
      } catch (err) {
        if (isSupabaseQuotaError(err)) {
          serverSupabaseFailed = true;
        }
      }
    }
  }

  const db = readDatabase();
  
  if (!db.deleted_maps_reviews) db.deleted_maps_reviews = [];
  if (!db.deleted_maps_reviews.includes(cleanId)) {
    db.deleted_maps_reviews.push(cleanId);
  }

  if (db.maps_orders) {
    db.maps_orders = db.maps_orders.filter((o: any) => o.id !== cleanId);
  }
  if (db.maps_reviews) {
    db.maps_reviews = db.maps_reviews.filter((o: any) => o.id !== cleanId);
  }
  writeDatabase(db);

  res.json({ success: true, message: 'Maps order deleted and blacklisted' });
};

app.delete('/api/maps_orders/:id', requireAuth, handleDeleteMapsOrders);
app.delete('/api/maps_reviews/:id', requireAuth, handleDeleteMapsOrders);

// --- REPORT MAPS API (Dedicated to Supabase 'report_maps' table) ---
app.get('/api/report_maps', async (req, res) => {
  const limit = Number(req.query.limit) || 50000;
  const forceRefresh = req.query.refresh === 'true';
  const db = readDatabase();
  const deletedReportMaps = db.deleted_report_maps || [];

  if (supabase && !serverSupabaseFailed) {
    try {
      const reportCols = 'id,maps_link,client_name,store_name,service_type,slot,reason,notes,proof_link,status,payment_status,created_by,created_at,updated_at';
      const data = await fetchServerSupabaseWithFallback(supabase, 'report_maps', 'report_maps', 'created_at', false, forceRefresh, limit, reportCols);
      if (data && data.length > 0) {
        const filtered = data.filter((o: any) => o.created_by !== '__DELETED__' && !deletedReportMaps.includes(o.id));
        return res.json(filtered);
      }
    } catch (e) {
      if (isSupabaseQuotaError(e)) serverSupabaseFailed = true;
    }
  }

  const filteredLocal = (db.report_maps || [])
    .filter((o: any) => o.created_by !== '__DELETED__' && !deletedReportMaps.includes(o.id));
  res.json(filteredLocal);
});

// Alias for external consumers like gmanagement
app.get('/api/report-maps', async (req, res) => {
  req.url = '/api/report_maps';
  app._router.handle(req, res);
});

// Dedicated lightweight endpoint for external consumer 'gmanagement'
// Returns ONLY reviewer progress status with minimal egress & 4-min server cache
app.get('/api/reviewer-progress', async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  const limit = Number(req.query.limit) || 5000;
  const db = readDatabase();
  const deletedMaps = db.deleted_maps_reviews || db.deleted_maps_orders || [];

  if (supabase && !serverSupabaseFailed) {
    try {
      // Select ONLY progress-critical columns (saving 90% bandwidth!)
      const progressCols = 'id,client_name,store_name,review_type,target_count,reviewer_accounts,status,updated_at';
      const data = await fetchServerSupabaseWithFallback(supabase, 'maps_orders', 'maps_order', 'updated_at', false, forceRefresh, limit, progressCols);
      if (data && data.length > 0) {
        const progressList = data
          .filter((o: any) => o.created_by !== '__DELETED__' && !deletedMaps.includes(o.id))
          .map((item: any) => {
            const accs = parseServerReviewerAccounts(item.reviewer_accounts);
            const doneCount = accs.filter((a: any) => a && (a.status === 'DONE' || a.completed)).length;
            const target = Number(item.target_count) || 0;
            return {
              id: item.id,
              client_name: item.client_name || '',
              store_name: item.store_name || '',
              review_type: item.review_type || 'Custom',
              target_count: target,
              completed_count: doneCount,
              progress_pct: target > 0 ? Math.round((doneCount / target) * 100) : (item.status === 'DONE' ? 100 : 0),
              status: item.status || 'PENDING',
              updated_at: item.updated_at
            };
          });
        return res.json(progressList);
      }
    } catch (err) {
      console.warn('Error fetching reviewer-progress from Supabase:', err);
    }
  }

  const localList = db.maps_orders || db.maps_reviews || [];
  const localProgress = localList
    .filter((o: any) => o.created_by !== '__DELETED__' && !deletedMaps.includes(o.id))
    .map((item: any) => {
      const accs = parseServerReviewerAccounts(item.reviewer_accounts);
      const doneCount = accs.filter((a: any) => a && (a.status === 'DONE' || a.completed)).length;
      const target = Number(item.target_count) || 0;
      return {
        id: item.id,
        client_name: item.client_name || '',
        store_name: item.store_name || '',
        review_type: item.review_type || 'Custom',
        target_count: target,
        completed_count: doneCount,
        progress_pct: target > 0 ? Math.round((doneCount / target) * 100) : (item.status === 'DONE' ? 100 : 0),
        status: item.status || 'PENDING',
        updated_at: item.updated_at
      };
    });
  res.json(localProgress);
});

// Daily Supabase Egress Monitoring API (Target: < 150 MB / day)
app.get('/api/egress-stats', (req, res) => {
  res.json(egressTracker.getSummary());
});

app.post('/api/report_maps', requireAuth, async (req: any, res) => {
  let finalCreator = req.body.created_by?.trim() ? getSlotIndicatorName(req.body.created_by) : '';
  const authInputer = req.user?.inputer || (req.user?.slot ? getSlotIndicatorName(req.user.slot) : (req.user?.role === 'admin' ? 'owner' : ''));
  if (authInputer && authInputer !== 'adminshp') {
    finalCreator = authInputer;
  } else if (!finalCreator) {
    finalCreator = authInputer || 'owner';
  }

  console.log('⚡ [BACKEND API] POST /api/report_maps:', {
    reqUser: req.user,
    bodyCreatedBy: req.body.created_by,
    resolvedFinalCreator: finalCreator
  });

  const newReport = {
    id: req.body.id || ('rep-' + Date.now().toString().slice(-6)),
    maps_link: req.body.maps_link || '',
    client_name: req.body.client_name || '',
    store_name: req.body.store_name || '',
    service_type: req.body.service_type || 'G_MAPS',
    slot: Number(req.body.slot) || 1,
    reason: req.body.reason || req.body.notes || '',
    notes: req.body.notes || req.body.reason || '',
    proof_link: req.body.proof_link || '',
    status: req.body.status || 'READY',
    payment_status: req.body.payment_status || 'UNPAID',
    created_by: finalCreator,
    created_at: req.body.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  if (supabase && !serverSupabaseFailed) {
    try {
      const { data, error } = await supabase
        .from('report_maps')
        .insert([newReport])
        .select()
        .single();
      if (!error && data) {
        clearServerSupabaseCache('report_maps');
        return res.status(201).json(data);
      }
    } catch {}
  }

  const db = readDatabase();
  if (!db.report_maps) db.report_maps = [];
  db.report_maps.push(newReport);
  writeDatabase(db);
  res.status(201).json(newReport);
});

app.put('/api/report_maps/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  const updatePayload = { ...req.body, updated_at: new Date().toISOString() };

  if (supabase && !serverSupabaseFailed) {
    try {
      const { data, error } = await supabase
        .from('report_maps')
        .update(updatePayload)
        .eq('id', id)
        .select()
        .single();
      if (!error && data) {
        clearServerSupabaseCache('report_maps');
        return res.json(data);
      }
    } catch {}
  }

  const db = readDatabase();
  const idx = (db.report_maps || []).findIndex((o: any) => o.id === id);
  if (idx !== -1) {
    db.report_maps[idx] = {
      ...db.report_maps[idx],
      ...updatePayload
    };
    writeDatabase(db);
    res.json(db.report_maps[idx]);
  } else {
    const newEntry = { id, ...updatePayload };
    if (!db.report_maps) db.report_maps = [];
    db.report_maps.push(newEntry);
    writeDatabase(db);
    res.json(newEntry);
  }
});

app.delete('/api/report_maps/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!id || typeof id !== 'string' || !id.trim() || id === 'undefined' || id === 'null') {
    return res.status(400).json({ error: 'Invalid ID' });
  }
  const cleanId = id.trim();

  if (supabase && !serverSupabaseFailed) {
    try {
      const { error } = await supabase
        .from('report_maps')
        .delete()
        .eq('id', cleanId);
      if (!error) {
        clearServerSupabaseCache('report_maps');
      }
    } catch {}
  }

  const db = readDatabase();
  if (!db.deleted_report_maps) db.deleted_report_maps = [];
  if (!db.deleted_report_maps.includes(cleanId)) {
    db.deleted_report_maps.push(cleanId);
  }

  db.report_maps = (db.report_maps || []).filter((o: any) => o.id !== cleanId);
  writeDatabase(db);

  res.json({ success: true, message: 'Report map deleted' });
});

// 3. FINANCIAL & STATS DASHBOARD API
app.get('/api/dashboard/stats', requireAuth, async (req, res) => {
  try {
    const orders = await webOrdersStore.listOrders();
    const totalOrders = orders.length;
    const totalRevenue = orders
      .filter((o: Order) => o.payment_status === 'PAID')
      .reduce((sum: number, o: Order) => sum + Number(o.total_price || 0), 0);

    const pendingOrders = orders.filter((o: Order) => o.payment_status === 'PENDING').length;
    const completedOrders = orders.filter((o: Order) => o.payment_status === 'PAID').length;

    const revenueMap: Record<string, number> = {};
    orders
      .filter((o: Order) => o.payment_status === 'PAID')
      .forEach((o: Order) => {
        revenueMap[o.product_name] = (revenueMap[o.product_name] || 0) + Number(o.total_price || 0);
      });

    const revenueByProduct = Object.entries(revenueMap).map(([name, value]) => ({
      name,
      value
    }));

    const recentOrders = [...orders]
      .sort((a: Order, b: Order) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 10);

    res.json({
      totalOrders,
      totalRevenue,
      pendingOrders,
      completedOrders,
      revenueByProduct,
      recentOrders
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Gagal menghitung statistik pesanan web.' });
  }
});

// 4. TRANSLATION API (GEMINI)
app.post('/api/translate', async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) {
      return res.status(400).json({ error: 'Text to translate is required' });
    }
    
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.warn('GEMINI_API_KEY is not set. Falling back to original text.');
      return res.json({ translation: text });
    }

    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: `Translate the following Indonesian service/product catalog text into natural-sounding English. Return only the translated English text. Do not add any introduction, explanations, quotes, or notes. Keep original formatting.

Text:
${text}`,
    });

    const translation = response.text?.trim() || text;
    res.json({ translation });
  } catch (error) {
    console.error('Translation error:', error);
    res.status(500).json({ error: 'Failed to translate' });
  }
});

// --- 5. GOOGLE SPREADSHEET 2-WAY SYNC & EXPORT/IMPORT API ---

// 5.1 EXPORT CSV (100% Matching Google Sheets Format)
app.get('/api/sheets/export-csv', requireAuth, async (req, res) => {
  const type = (req.query.type as string) || 'maps_reviews';
  const db = readDatabase();
  const deletedMaps = db.deleted_maps_reviews || [];
  const deletedShopee = db.deleted_shopee_orders || [];
  const deletedOrders = db.deleted_orders || [];

  try {
    if (type === 'maps_reviews' || type === 'maps_orders') {
      let data: any[] = [];
      if (supabase && !serverSupabaseFailed) {
        try {
          const sData = await fetchServerSupabaseWithFallback(supabase, 'maps_orders', 'maps_order', 'created_at', false, true, 50000);
          if (sData && sData.length > 0) {
            data = sData;
          }
        } catch (e) {
          if (isSupabaseQuotaError(e)) serverSupabaseFailed = true;
        }
      }
      if (data.length === 0) {
        data = db.maps_reviews || [];
      }

      const filtered = data
        .filter((o: any) => o.created_by !== '__DELETED__' && !deletedMaps.includes(o.id))
        .map((o: any) => ({
          ...o,
          reviewer_accounts: parseServerReviewerAccounts(o.reviewer_accounts)
        }));

      // CSV Header matching Google Sheets
      const headers = [
        'row_id',
        'TANGGAL',
        'KLIEN',
        'STORE',
        'TIPE REVIEW',
        'TARGET LINK',
        'INPUT PROGRES AKUN',
        'CLUE',
        'LINK BUKTI',
        'STATUS',
        'updated_at',
        'TARGET AKUN'
      ];

      const csvRows = [headers.join(',')];

      for (const row of filtered) {
        const accountsJson = JSON.stringify(row.reviewer_accounts || []);
        // CSV escape function
        const escapeCsv = (val: any) => {
          if (val === null || val === undefined) return '""';
          const str = String(val);
          return `"${str.replace(/"/g, '""')}"`;
        };

        const values = [
          escapeCsv(row.id),
          escapeCsv(row.created_at || new Date().toISOString()),
          escapeCsv(row.client_name || ''),
          escapeCsv(row.store_name || 'MP'),
          escapeCsv(row.review_type || 'G_MAPS'),
          escapeCsv(row.maps_link || ''),
          escapeCsv(accountsJson),
          escapeCsv(row.notes || ''),
          escapeCsv(row.proof_link || ''),
          escapeCsv(row.status || 'PENDING'),
          escapeCsv(row.updated_at || row.created_at || new Date().toISOString()),
          escapeCsv(row.target_count || 1)
        ];
        csvRows.push(values.join(','));
      }

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="GM_Agency_Maps_Reviews_${new Date().toISOString().slice(0, 10)}.csv"`);
      return res.send(csvRows.join('\r\n'));
    }

    if (type === 'shopee_orders') {
      let data: any[] = [];
      if (supabase && !serverSupabaseFailed) {
        try {
          const sData = await fetchServerSupabaseWithFallback(supabase, 'shopee_orders', 'shopee-orders', 'created_at', false, true, 50000);
          if (sData && sData.length > 0) data = sData;
        } catch (e) {
          if (isSupabaseQuotaError(e)) serverSupabaseFailed = true;
        }
      }
      if (data.length === 0) data = db.shopee_orders || [];

      const filtered = data.filter((o: any) => o.created_by !== '__DELETED__' && !deletedShopee.includes(o.id));
      const headers = ['row_id', 'TANGGAL', 'NAMA TOKO', 'PEMBELI', 'TIPE JASA', 'QTY', 'TARGET LINK', 'STATUS KERJA', 'CATATAN', 'ADMIN BY'];
      const csvRows = [headers.join(',')];

      for (const row of filtered) {
        const escapeCsv = (val: any) => `"${String(val || '').replace(/"/g, '""')}"`;
        csvRows.push([
          escapeCsv(row.id),
          escapeCsv(row.created_at),
          escapeCsv(row.store_name),
          escapeCsv(row.buyer_name),
          escapeCsv(row.service_type),
          escapeCsv(row.quantity),
          escapeCsv(row.target_link),
          escapeCsv(row.status || 'PENDING'),
          escapeCsv(row.notes),
          escapeCsv(row.created_by)
        ].join(','));
      }

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="GM_Agency_Shopee_Orders_${new Date().toISOString().slice(0, 10)}.csv"`);
      return res.send(csvRows.join('\r\n'));
    }

    if (type === 'orders') {
      const filtered = await webOrdersStore.listOrders();
      const headers = ['row_id', 'TANGGAL', 'PEMBELI', 'NO WA', 'LAYANAN', 'LINK TARGET', 'TOTAL HARGA', 'STATUS BAYAR', 'CATATAN'];
      const csvRows = [headers.join(',')];

      for (const row of filtered) {
        const escapeCsv = (val: any) => `"${String(val || '').replace(/"/g, '""')}"`;
        csvRows.push([
          escapeCsv(row.id),
          escapeCsv(row.created_at),
          escapeCsv(row.buyer_name),
          escapeCsv(row.phone_number),
          escapeCsv(row.product_name),
          escapeCsv(row.target_link || row.target_spam_phone),
          escapeCsv(row.total_price),
          escapeCsv(row.payment_status),
          escapeCsv(row.notes)
        ].join(','));
      }

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="GM_Agency_Orders_${new Date().toISOString().slice(0, 10)}.csv"`);
      return res.send(csvRows.join('\r\n'));
    }

    res.status(400).json({ error: 'Tipe export tidak valid' });
  } catch (err: any) {
    console.error('Export CSV error:', err);
    res.status(500).json({ error: 'Gagal membuat file CSV: ' + err.message });
  }
});

// Helper to parse CSV string into array of objects on server
function parseServerCsvToRecords(csvText: string): Record<string, string>[] {
  const lines: string[] = [];
  let currentLine = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const nextChar = csvText[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        currentLine += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
        currentLine += '"';
      }
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (currentLine.trim()) lines.push(currentLine);
      currentLine = '';
      if (char === '\r' && nextChar === '\n') i++;
    } else {
      currentLine += char;
    }
  }
  if (currentLine.trim()) lines.push(currentLine);
  if (lines.length < 2) return [];

  const parseRow = (rowStr: string): string[] => {
    const cells: string[] = [];
    let cell = '';
    let inQ = false;
    for (let i = 0; i < rowStr.length; i++) {
      const c = rowStr[i];
      const nc = rowStr[i + 1];
      if (c === '"') {
        if (inQ && nc === '"') {
          cell += '"';
          i++;
        } else {
          inQ = !inQ;
        }
      } else if (c === ',' && !inQ) {
        cells.push(cell.trim());
        cell = '';
      } else {
        cell += c;
      }
    }
    cells.push(cell.trim());
    return cells;
  };

  const headers = parseRow(lines[0]).map(h => h.trim().toLowerCase());
  const results: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const rowValues = parseRow(lines[i]);
    const obj: Record<string, string> = {};
    headers.forEach((header, idx) => {
      obj[header] = rowValues[idx] || '';
    });
    results.push(obj);
  }
  return results;
}

const parseImportTabPref = (raw: any): SpreadsheetTabPreference => {
  if (
    raw === 'KELOLADATA' ||
    raw === 'shopee_orders' ||
    raw === 'REPORT ALL SOSMED' ||
    raw === 'JASA SPAM WHATSAPP' ||
    raw === 'BOT_BOTH'
  ) {
    return raw;
  }
  return 'auto';
};

// 5.1 REPORT SOSMED PREVIEW & IDEMPOTENT CONFIRM IMPORT (SUPABASE + gm_pay_order_status)
app.post('/api/imports/report-sosmed/preview', requireRole('admin', 'adminshp'), async (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body || {};
    const sourceType = body.sourceType === 'sheet_url' || body.sourceType === 'paste' ? body.sourceType : 'csv';
    const sheetUrl = typeof body.sheetUrl === 'string' ? body.sheetUrl.trim() : '';

    if (sourceType === 'sheet_url' && !isAllowedGoogleSheetUrl(sheetUrl)) {
      return res.status(400).json({
        success: false,
        error: 'URL Spreadsheet tidak valid atau tidak diizinkan. Gunakan link HTTPS docs.google.com atau script.google.com.',
      });
    }

    const adapter = createSupabaseImportAdapter();
    const preview = await generateImportPreview(adapter, {
      sourceType,
      sheetUrl,
      tabName: parseImportTabPref(body.tabName),
      csvText: typeof body.csvText === 'string' ? body.csvText : '',
      sourceName: sanitizeText(body.sourceName || (sourceType === 'paste' ? 'paste-csv' : 'upload-csv'), 200),
      defaultDate: typeof body.defaultDate === 'string' ? body.defaultDate.trim() : undefined,
      orderTypeFilter:
        body.orderTypeFilter === 'SPAM_WA' || body.orderTypeFilter === 'ALL'
          ? body.orderTypeFilter
          : 'REPORT_ALL_SOSMED',
      targetWibDate: typeof body.targetWibDate === 'string' && body.targetWibDate.trim() ? body.targetWibDate.trim() : undefined,
    });

    return res.json(preview);
  } catch (err: any) {
    console.error('Report Sosmed preview error:', err);
    return res.status(400).json({
      success: false,
      error: err?.message || 'Gagal membuat pratinjau impor Report Sosmed.',
    });
  }
});

app.post('/api/imports/report-sosmed/confirm', requireRole('admin', 'adminshp'), async (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body || {};
    const sourceType = body.sourceType === 'sheet_url' || body.sourceType === 'paste' ? body.sourceType : 'csv';
    const sheetUrl = typeof body.sheetUrl === 'string' ? body.sheetUrl.trim() : '';

    if (sourceType === 'sheet_url' && !isAllowedGoogleSheetUrl(sheetUrl)) {
      return res.status(400).json({
        success: false,
        error: 'URL Spreadsheet tidak valid atau tidak diizinkan.',
      });
    }

    const selectedRowKeys = Array.isArray(body.selectedRowKeys) ? body.selectedRowKeys : [];
    const allowDoubtfulOverrides = Array.isArray(body.allowDoubtfulOverrides) ? body.allowDoubtfulOverrides : [];

    const adapter = createSupabaseImportAdapter();
    const result = await executeConfirmImport(adapter, {
      sourceType,
      sheetUrl,
      tabName: parseImportTabPref(body.tabName),
      csvText: typeof body.csvText === 'string' ? body.csvText : '',
      sourceName: sanitizeText(body.sourceName || (sourceType === 'paste' ? 'paste-csv' : 'upload-csv'), 200),
      defaultDate: typeof body.defaultDate === 'string' ? body.defaultDate.trim() : undefined,
      orderTypeFilter:
        body.orderTypeFilter === 'SPAM_WA' || body.orderTypeFilter === 'ALL'
          ? body.orderTypeFilter
          : 'REPORT_ALL_SOSMED',
      targetWibDate: typeof body.targetWibDate === 'string' && body.targetWibDate.trim() ? body.targetWibDate.trim() : undefined,
      selectedRowKeys,
      allowDoubtfulOverrides,
      confirmedBy: req.user?.inputer || req.user?.username || 'admin',
    });

    if (!result.success) {
      return res.status(result.failedCount > 0 || !adapter.hasSecretKey() ? 500 : 400).json(result);
    }

    clearServerSupabaseCache('shopee_orders');
    clearServerSupabaseCache('shopee-orders');
    return res.json(result);
  } catch (err: any) {
    console.error('Report Sosmed confirm error:', err);
    return res.status(500).json({
      success: false,
      importedCount: 0,
      skippedCount: 0,
      blockedCount: 0,
      failedCount: 1,
      results: [],
      error: err?.message || 'Gagal mengonfirmasi impor Report Sosmed.',
    });
  }
});

// 5.1b WORKER SHEET SYNC (REPORT ALL SOSMED & JASA SPAM WHATSAPP -> shopee_orders.worker_id + work_order + auto-create sheet-first orders)
app.get('/api/settings/worker-sheet', requireRole('admin', 'adminshp'), async (req, res) => {
  const cfg = await loadWorkerSheetConfig();
  res.json(cfg);
});

app.post('/api/settings/worker-sheet', requireRole('admin', 'adminshp'), async (req, res) => {
  const sheetUrl = typeof req.body?.sheetUrl === 'string' ? req.body.sheetUrl.trim() : '';
  if (sheetUrl && !isAllowedGoogleSheetUrl(sheetUrl)) {
    return res.status(400).json({ error: 'URL Spreadsheet tidak valid. Gunakan https://docs.google.com/... atau script.google.com.' });
  }
  const minWibDate = typeof req.body?.minWibDate === 'string' ? req.body.minWibDate.trim() : '';
  const autoCreateMissing = req.body?.autoCreateMissing !== false;
  const autoCreateMinWibDate =
    typeof req.body?.autoCreateMinWibDate === 'string'
      ? req.body.autoCreateMinWibDate.trim()
      : DEFAULT_AUTO_CREATE_FROM_WIB;

  const saved = await saveWorkerSheetConfig({
    sheetUrl,
    minWibDate,
    autoCreateMissing,
    autoCreateMinWibDate,
  });
  return res.json({ success: true, ...saved });
});

function mirrorWorkerSyncResultToLocalDb(result: Awaited<ReturnType<typeof syncWorkersFromBotSheets>>) {
  const db = readDatabase();
  if (!db.shopee_orders) db.shopee_orders = [];
  let changed = false;
  for (const item of result.matchedItems) {
    if (item.status === 'UPDATED' || (item.status === 'WAITING_TAKE' && item.workOrderUpdated)) {
      const idx = db.shopee_orders.findIndex((o: any) => o.id === item.matchedOrderId);
      if (idx !== -1) {
        if (item.nextWorker) db.shopee_orders[idx].worker_id = item.nextWorker;
        if (item.workOrderUpdated) db.shopee_orders[idx].work_order = item.workOrderUpdated;
        changed = true;
      }
    } else if (item.status === 'CREATED' && item.createdOrder) {
      if (!db.shopee_orders.some((o: any) => o.id === item.createdOrder!.id)) {
        db.shopee_orders.unshift(item.createdOrder);
        changed = true;
      }
    }
  }
  if (changed) {
    writeDatabase(db);
  }
}

app.post('/api/shopee_orders/sync-workers', requireRole('admin', 'adminshp'), async (req, res) => {
  try {
    const body = req.body || {};
    const sourceType = body.sourceType === 'sheet_url' || body.sourceType === 'paste' ? body.sourceType : 'csv';
    const sheetUrl = typeof body.sheetUrl === 'string' ? body.sheetUrl.trim() : '';

    if (sourceType === 'sheet_url' && !isAllowedGoogleSheetUrl(sheetUrl)) {
      return res.status(400).json({
        success: false,
        error: 'URL Google Spreadsheet tidak valid. Gunakan link HTTPS docs.google.com atau script.google.com.',
      });
    }

    const adapter = createSupabaseImportAdapter();
    // Default minWibDate is empty ('') so worker names & No Order also match and backfill existing historical orders
    const minWibDate = typeof body.minWibDate === 'string' ? body.minWibDate.trim() : '';
    const autoCreateMissing = body.autoCreateMissing !== false;
    const autoCreateMinWibDate =
      typeof body.autoCreateMinWibDate === 'string'
        ? body.autoCreateMinWibDate.trim()
        : DEFAULT_AUTO_CREATE_FROM_WIB;
    const dryRun = Boolean(body.dryRun);

    const result = await syncWorkersFromBotSheets(adapter, {
      sourceType,
      sheetUrl,
      tabName: parseImportTabPref(body.tabName || 'BOT_BOTH'),
      csvText: typeof body.csvText === 'string' ? body.csvText : '',
      sosmedCsvText: typeof body.sosmedCsvText === 'string' ? body.sosmedCsvText : '',
      spamWaCsvText: typeof body.spamWaCsvText === 'string' ? body.spamWaCsvText : '',
      minWibDate,
      autoCreateMissing,
      autoCreateMinWibDate,
      dryRun,
    });

    if (!dryRun && (result.updatedWorkersCount > 0 || result.updatedWorkOrdersCount > 0 || result.createdOrdersCount > 0)) {
      clearServerSupabaseCache('shopee_orders');
      clearServerSupabaseCache('shopee-orders');
      mirrorWorkerSyncResultToLocalDb(result);
    }

    if (sourceType === 'sheet_url' && sheetUrl && (!dryRun || body.saveConfig)) {
      await saveWorkerSheetConfig({
        sheetUrl,
        minWibDate,
        autoCreateMissing,
        autoCreateMinWibDate,
        ...(!dryRun ? { lastSyncedAt: new Date().toISOString() } : {}),
      });
    }

    return res.status(result.success ? 200 : 500).json(result);
  } catch (err: any) {
    console.error('Worker sheet sync error:', err);
    return res.status(400).json({
      success: false,
      error: err?.message || 'Gagal menyinkronkan worker dari Sheet REPORT ALL SOSMED & JASA SPAM WHATSAPP.',
    });
  }
});

async function runAutoWorkerSync(force: boolean, clientSheetUrl: string) {
  const emptyCounts = {
    updatedWorkersCount: 0,
    updatedWorkOrdersCount: 0,
    createdOrdersCount: 0,
  };
  if (!force && Date.now() - lastAutoWorkerSyncMs < WORKER_AUTO_SYNC_INTERVAL_MS) {
    return { success: true, configured: true, skipped: true, cachedCooldown: true,
      workerChangesAt: lastWorkerChangesAt, ...emptyCounts };
  }

  const cfg = await loadWorkerSheetConfig();
  const usePrivateSheets = hasPrivateWorkerSheets();
  let effectiveSheetUrl = cfg.sheetUrl;
  if (!usePrivateSheets && !effectiveSheetUrl && clientSheetUrl && isAllowedGoogleSheetUrl(clientSheetUrl)) {
    effectiveSheetUrl = clientSheetUrl;
    await saveWorkerSheetConfig({ sheetUrl: clientSheetUrl });
  }
  if (!usePrivateSheets && (!effectiveSheetUrl || !isAllowedGoogleSheetUrl(effectiveSheetUrl))) {
    return { success: true, configured: false, skipped: true, workerChangesAt: lastWorkerChangesAt, ...emptyCounts };
  }
  lastAutoWorkerSyncMs = Date.now();

  const adapter = createSupabaseImportAdapter();
  const privateTabs = usePrivateSheets ? await readPrivateWorkerSheets() : undefined;
  const currentAssignments = privateTabs ? snapshotAssignments(privateTabs) : undefined;
  if (currentAssignments && !lastSheetAssignments) lastSheetAssignments = await loadAssignmentSnapshot();
  const changes = currentAssignments && lastSheetAssignments
    ? changedAssignments(lastSheetAssignments, currentAssignments)
    : undefined;
  const changedResult = changes?.size ? await syncWorkersFromBotSheets(adapter, {
    sourceType: 'sheet_url',
    prebuiltTabs: privateTabs,
    strictSheetRows: true,
    reflectSheetWorkers: true,
    changedAssignmentRows: changes,
    autoCreateMissing: false,
    dryRun: false,
  }) : undefined;
  const recentResult = await syncWorkersFromBotSheets(adapter, {
    sourceType: 'sheet_url',
    sheetUrl: effectiveSheetUrl,
    tabName: 'BOT_BOTH',
    prebuiltTabs: privateTabs,
    strictSheetRows: usePrivateSheets,
    minWibDate: usePrivateSheets ? (process.env.WORKER_BOT_SYNC_FROM_WIB || DEFAULT_AUTO_CREATE_FROM_WIB) : cfg.minWibDate || '',
    autoCreateMissing: cfg.autoCreateMissing !== false,
    autoCreateMinWibDate: cfg.autoCreateMinWibDate || DEFAULT_AUTO_CREATE_FROM_WIB,
    dryRun: false,
  });
  const result = changedResult ? {
    ...recentResult,
    success: recentResult.success && changedResult.success,
    failedCount: recentResult.failedCount + changedResult.failedCount,
    matchedCount: recentResult.matchedCount + changedResult.matchedCount,
    updatedWorkersCount: recentResult.updatedWorkersCount + changedResult.updatedWorkersCount,
    updatedWorkOrdersCount: recentResult.updatedWorkOrdersCount + changedResult.updatedWorkOrdersCount,
    matchedItems: [...recentResult.matchedItems, ...changedResult.matchedItems],
  } : recentResult;
  if (result.success && currentAssignments &&
      JSON.stringify([...currentAssignments]) !== JSON.stringify([...(lastSheetAssignments || [])])) {
    await saveAssignmentSnapshot(currentAssignments);
    lastSheetAssignments = currentAssignments;
  }

  if (result.updatedWorkersCount || result.updatedWorkOrdersCount || result.createdOrdersCount) {
    lastWorkerChangesAt = Math.max(Date.now(), lastWorkerChangesAt + 1);
    clearServerSupabaseCache('shopee_orders');
    clearServerSupabaseCache('shopee-orders');
    mirrorWorkerSyncResultToLocalDb(result);
    await saveWorkerSheetConfig({ lastSyncedAt: new Date(lastWorkerChangesAt).toISOString() });
  }
  if (!result.success) {
    console.warn('Auto worker sync had failed rows:', result.failedCount);
  }

  return {
    success: result.success,
    configured: true,
    skipped: false,
    workerChangesAt: lastWorkerChangesAt,
    updatedWorkersCount: result.updatedWorkersCount,
    updatedWorkOrdersCount: result.updatedWorkOrdersCount,
    createdOrdersCount: result.createdOrdersCount,
    waitingTakeCount: result.waitingTakeCount,
    matchedCount: result.matchedCount,
  };
}

function getWorkerAutoSync(force = false, clientSheetUrl = '') {
  if (!autoWorkerSyncInFlight) {
    autoWorkerSyncInFlight = withWorkerSheetLock(() => runAutoWorkerSync(force, clientSheetUrl)).finally(() => {
      autoWorkerSyncInFlight = undefined;
    });
  }
  return autoWorkerSyncInFlight;
}

app.patch('/api/shopee_orders/:id/sheet-assignment', requireRole('admin', 'adminshp'), async (req: AuthenticatedRequest, res) => {
  const id = req.params.id;
  const { field, value, previous } = req.body || {};
  if (!/^[\w-]{1,128}$/.test(id) || (field !== 'worker_id' && field !== 'work_order') ||
      typeof value !== 'string' || !cleanWorkerValue(value) || value.trim().length > 100 ||
      /[\r\n\u0000-\u001f]/.test(value) || typeof previous !== 'string') {
    return res.status(400).json({ error: 'Isian Worker atau No Order tidak valid.' });
  }
  try {
    const result = await withWorkerSheetLock(async () => {
      const adapter = createSupabaseImportAdapter();
      if (!adapter.hasSecretKey() || !adapter.fetchExistingOrder || !adapter.updateShopeeOrderWorker || !hasPrivateWorkerSheets()) {
        return { http: 503, error: 'Akses penyimpanan spreadsheet belum dikonfigurasi.' };
      }
      const order = await adapter.fetchExistingOrder(id);
      if (!order || order.created_by === '__DELETED__') return { http: 404, error: 'Pesanan tidak ditemukan.' };
      if (req.user?.role === 'adminshp' && order.created_by &&
          getSlotIndicatorName(order.created_by) !== getSlotIndicatorName(req.user.inputer || req.user.slot || req.user.username)) {
        return { http: 403, error: 'Pesanan ini hanya bisa diedit oleh admin yang menginput.' };
      }
      const assignment = field as AssignmentField;
      const nextValue = value.trim();
      if (cleanWorkerValue(order[assignment]) !== cleanWorkerValue(previous) &&
          cleanWorkerValue(order[assignment]) !== nextValue) {
        return { http: 409, error: 'Isian baru berubah. Muat ulang sebelum menyimpan.' };
      }
      const date = toWibDateString(order.created_at);
      if (!date) return { http: 409, error: 'Tanggal pesanan tidak valid untuk pencocokan spreadsheet.' };
      const nearbyOrders = await adapter.fetchExistingOrders(shiftWibDate(date, -1) || date, shiftWibDate(date, 1) || date);
      if (!lastSheetAssignments) lastSheetAssignments = await loadAssignmentSnapshot();
      await writePrivateAssignment(order, nearbyOrders, assignment, nextValue, lastSheetAssignments);
      if (order[assignment] !== nextValue) {
        const patch = { [assignment]: nextValue };
        const { error } = await adapter.updateShopeeOrderWorker(id, patch, order);
        if (error) {
          lastAutoWorkerSyncMs = 0;
          console.warn('Sheet assignment written; database sync pending:', error);
          return { http: 409, error: 'Spreadsheet sudah tersimpan. GM Agency belum mengonfirmasi. Muat ulang.' };
        }
        const local = readDatabase();
        const localOrder = local.shopee_orders?.find((item: ShopeeOrder) => item.id === id);
        if (localOrder) {
          Object.assign(localOrder, patch);
          writeDatabase(local);
        }
        lastWorkerChangesAt = Math.max(Date.now(), lastWorkerChangesAt + 1);
        clearServerSupabaseCache('shopee_orders');
        clearServerSupabaseCache('shopee-orders');
      }
      return { http: 200, value: nextValue };
    });
    const { http, ...body } = result;
    return res.status(http).json(body);
  } catch (error) {
    if (error instanceof WorkerSheetConflict) return res.status(409).json({ error: error.message });
    console.warn('Manual worker sheet edit failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(502).json({ error: 'Spreadsheet belum mengonfirmasi perubahan. Coba lagi.' });
  }
});

app.post('/api/shopee_orders/auto-sync-workers', requireRole('admin', 'adminshp'), async (req, res) => {
  try {
    const body = req.body || {};
    const clientSheetUrl = typeof body.sheetUrl === 'string' ? body.sheetUrl.trim() : '';
    return res.json(await getWorkerAutoSync(Boolean(body.force), clientSheetUrl));
  } catch (err: any) {
    console.warn('Auto worker sync warning:', err?.message || err);
    return res.status(502).json({ success: false, error: 'Gagal auto-sync worker sheet.' });
  }
});

// 5.2 SYNC & IMPORT LANGSUNG DARI GOOGLE SPREADSHEET URL (PULL DATA LENGKAP MAPS & SHOPEE)
app.post('/api/sheets/sync-from-url', requireAuth, async (req, res) => {
  try {
    const rawUrl = (req.body.sheetUrl || '').trim() || 'https://docs.google.com/spreadsheets/d/1OQ38cPjGPNcc6G2lQuQLwDlXTQMIqoUvNN0jaWCZwHI/edit';
    if (!isAllowedGoogleSheetUrl(rawUrl)) {
      return res.status(400).json({ error: 'URL Spreadsheet tidak diizinkan. Gunakan URL HTTPS docs.google.com atau script.google.com.' });
    }
    
    let processedReviews: MapsReview[] = [];
    let processedShopee: ShopeeOrder[] = [];
    let syncMethod = '';

    // CASE A: Jika input adalah URL Google Apps Script Web App (doGet JSON)
    if (rawUrl.includes('script.google.com')) {
      try {
        const appRes = await fetch(rawUrl, {
          headers: { 'User-Agent': 'GM-Agency-Sync/1.0' }
        });
        const appJson: any = await appRes.json();
        if (appJson && (appJson.maps_orders || appJson.shopee_orders || appJson.keloladata || appJson.KELOLADATA || Array.isArray(appJson.data))) {
          syncMethod = 'Apps Script Web App JSON';
          
          const rawMaps = appJson.maps_orders || (Array.isArray(appJson.data?.maps_orders) ? appJson.data.maps_orders : []);
          const rawShp = appJson.shopee_orders || appJson.keloladata || appJson.KELOLADATA || (Array.isArray(appJson.data?.shopee_orders) ? appJson.data.shopee_orders : []);

          for (const m of rawMaps) {
            const id = String(m.row_id || m.id || '').trim() || ('map-' + Date.now().toString().slice(-6) + Math.floor(Math.random() * 1000));
            const client_name = String(m.KLIEN || m.client_name || m.client || m.pembeli || '').trim() || 'Pelanggan Maps';
            const store_name = String(m.STORE || m.store_name || m.toko || 'MP').trim();
            const review_type: 'G_MAPS' | 'TRIPAD' | 'REVIEW_APPS' = String(m['TIPE REVIEW'] || m.review_type || 'G_MAPS').toUpperCase().includes('TRIPAD') ? 'TRIPAD' : String(m['TIPE REVIEW'] || m.review_type || '').toUpperCase().includes('APP') ? 'REVIEW_APPS' : 'G_MAPS';
            const maps_link = String(m['TARGET LINK'] || m.maps_link || m.target_link || '').trim();
            const reviewer_accounts = parseServerReviewerAccounts(m['INPUT PROGRES AKUN'] || m.reviewer_accounts || m.akun);
            const notes = String(m.CLUE || m.notes || m.catatan || '').trim();
            const proof_link = String(m['LINK BUKTI'] || m.proof_link || m.bukti || '').trim();
            let statusRaw = String(m.STATUS || m.status || 'PENDING').trim().toUpperCase();
            let status: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE' = 'PENDING';
            if (statusRaw.includes('DONE')) status = 'DONE';
            else if (statusRaw.includes('PROGRESS') || statusRaw.includes('PROGRES')) status = 'PROGRESS';
            else if (statusRaw.includes('READY')) status = 'READY';
            else if (statusRaw.includes('REKAP')) status = 'SUDAH DIREKAP';
            const target_count = Number(m['TARGET AKUN'] || m.target_count || m.qty || 1) || Math.max(1, reviewer_accounts.length || 1);
            const created_at = String(m.TANGGAL || m.created_at || m.date || new Date().toISOString()).trim();

            processedReviews.push({
              id, client_name, store_name, review_type, maps_link, reviewer_accounts,
              notes, proof_link, status, target_count, created_at
            });
          }

          for (const s of rawShp) {
            const id = String(s.row_id || s.id || '').trim() || ('shp-' + Date.now().toString().slice(-6) + Math.floor(Math.random() * 1000));
            const store_name = String(s['NAMA TOKO'] || s.store_name || s.toko || '').trim();
            const buyer_name = String(s.PEMBELI || s.buyer_name || s.pembeli || '').trim();
            const service_type = String(s['TIPE JASA'] || s.service_type || s.layanan || 'SPAM_WA').trim();
            const quantity = Number(s.QTY || s.quantity || s.jumlah || 1) || 1;
            const target_link = String(s['TARGET LINK'] || s.target_link || s.target || '').trim();
            let statusRaw = String(s['STATUS KERJA'] || s.status || 'PENDING').trim().toUpperCase();
            let status: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE' = 'PROGRESS';
            if (statusRaw.includes('DONE')) status = 'DONE';
            else if (statusRaw.includes('PENDING')) status = 'PENDING';
            else if (statusRaw.includes('READY')) status = 'READY';
            else if (statusRaw.includes('REKAP')) status = 'SUDAH DIREKAP';
            const worker_id = String(s.WORKER || s.worker_id || '').trim();
            const work_order = String(s['WORK ORDER'] || s.work_order || '').trim();
            const notes = String(s.CATATAN || s.notes || '').trim();
            const created_by = String(s['ADMIN BY'] || s.created_by || 'Admin').trim();
            const created_at = String(s.TANGGAL || s.created_at || new Date().toISOString()).trim();

            processedShopee.push({
              id,
              order_type: service_type.toUpperCase().includes('SPAM') ? 'SPAM_WA' : 'REPORT_ALL_SOSMED',
              store_name, buyer_name, service_type, quantity, target_link, status,
              worker_id, work_order, notes, created_by, created_at,
              formatted_text: `Pesanan ${service_type} - Toko ${store_name} - ${buyer_name}`
            });
          }
        }
      } catch (appErr) {
        console.warn('Apps Script direct fetch failed, trying standard sheets extraction:', appErr);
      }
    }

    // CASE B: Standard Google Sheets URL (Fetch maps_orders & shopee_orders sheets)
    if (processedReviews.length === 0 && processedShopee.length === 0) {
      const match = rawUrl.match(/\/d\/([a-zA-Z0-9-_]+)/) || rawUrl.match(/id=([a-zA-Z0-9-_]+)/) || rawUrl.match(/key=([a-zA-Z0-9-_]+)/);
      if (!match || !match[1]) {
        return res.status(400).json({ error: 'Format link Google Spreadsheet tidak valid. Masukkan URL https://docs.google.com/spreadsheets/d/...' });
      }
      const sheetId = match[1];

      // Helper parser untuk GViz JSON
      const fetchGvizSheet = async (sheetNameParam: string): Promise<any[]> => {
        try {
          const gvizUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json${sheetNameParam ? `&sheet=${encodeURIComponent(sheetNameParam)}` : ''}`;
          const res = await fetch(gvizUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            }
          });
          const text = await res.text();
          if (text.includes('<!DOCTYPE') || text.includes('<html') || text.includes('accounts.google.com')) return [];
          const start = text.indexOf('{');
          const end = text.lastIndexOf('}');
          if (start === -1 || end === -1) return [];
          const json = JSON.parse(text.substring(start, end + 1));
          if (json.status === 'error') return [];
          const cols = (json.table?.cols || []).map((c: any) => (c.label || c.id || '').trim());
          const rows = json.table?.rows || [];
          return rows.map((r: any) => {
            const cells = r.c || [];
            const rowObj: Record<string, any> = {};
            cols.forEach((colName: string, idx: number) => {
              const val = cells[idx]?.v !== undefined && cells[idx]?.v !== null ? cells[idx].v : (cells[idx]?.f || '');
              rowObj[colName || `col_${idx}`] = val;
              rowObj[`col_${idx}`] = val;
            });
            return rowObj;
          });
        } catch (e) {
          return [];
        }
      };

      // 1. Fetch Sheet maps_orders
      let mapsRows = await fetchGvizSheet('maps_orders');
      if (mapsRows.length === 0) {
        // Fallback jika tab maps_orders tidak ditemukan namanya, coba tab default
        mapsRows = await fetchGvizSheet('');
      }

      // 2. Fetch Sheet shopee_orders & KELOLADATA (preserve old shopee_orders tab and support legacy KELOLADATA tab)
      let shopeeRows = await fetchGvizSheet('shopee_orders');
      const keloladataRows = await fetchGvizSheet('KELOLADATA');
      if (shopeeRows.length === 0 && keloladataRows.length > 0) {
        shopeeRows = keloladataRows;
      }

      syncMethod = 'Google Sheets GViz Engine';

      // Parse Maps Rows
      for (const row of mapsRows) {
        // Direct matching priority based on actual sheet columns:
        // Col 0 (A): id
        // Col 1 (B): client_name
        // Col 2 (C): maps_link
        // Col 3 (D): target_count
        // Col 4 (E): reviewer_accounts
        // Col 5 (F): proof_link
        // Col 6 (G): status
        // Col 7 (H): created_at
        // Col 8 (I): store_name
        // Col 9 (J): notes / CLUE
        // Col 10 (K): review_type
        // Col 11 (L): created_by
        const getVal = (exactKey: string, fallbackKeywords: string[] = []): string => {
          if (row[exactKey] !== undefined && row[exactKey] !== null && String(row[exactKey]).trim() !== '') {
            return String(row[exactKey]).trim();
          }
          for (const kw of fallbackKeywords) {
            for (const k of Object.keys(row)) {
              if (k.toLowerCase() === kw.toLowerCase() || k.toLowerCase().includes(kw.toLowerCase())) {
                const val = row[k];
                if (val !== undefined && val !== null && String(val).trim() !== '') {
                  return String(val).trim();
                }
              }
            }
          }
          return '';
        };

        const rawId = getVal('id', ['row_id', 'col_0']);
        const rawClient = getVal('client_name', ['klien', 'client', 'nama klien', 'pembeli', 'col_1']);
        const rawMapsLink = getVal('maps_link', ['target link', 'maps', 'link maps', 'col_2']);
        const rawStore = getVal('store_name', ['store', 'toko', 'nama toko', 'col_8']);

        if (!rawId && !rawClient && !rawMapsLink && !rawStore) continue;

        const id = rawId || ('map-' + Date.now().toString().slice(-6) + Math.floor(Math.random() * 1000));
        const client_name = rawClient || 'Pelanggan Maps';
        const store_name = rawStore || 'MP';
        const rawType = (getVal('review_type', ['tipe review', 'tipe', 'type', 'col_10']) || 'G_MAPS').toUpperCase();
        const review_type: 'G_MAPS' | 'TRIPAD' | 'REVIEW_APPS' = (rawType.includes('TRIPAD')) ? 'TRIPAD' : (rawType.includes('APP')) ? 'REVIEW_APPS' : 'G_MAPS';
        const maps_link = rawMapsLink || 'https://maps.google.com';
        const reviewer_accounts = parseServerReviewerAccounts(getVal('reviewer_accounts', ['input progres akun', 'progres', 'akun', 'reviewer', 'col_4']));
        const notes = getVal('notes', ['clue', 'catatan', 'keterangan', 'col_9']);
        // proof_link is user manual input; if empty in sheet, keep it empty ""
        const rawProof = getVal('proof_link', ['link bukti', 'bukti', 'proof', 'col_5']);
        const proof_link = rawProof || '';
        let statusRaw = (getVal('status', ['status', 'col_6']) || 'PENDING').toUpperCase();
        let status: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE' = 'PENDING';
        if (statusRaw.includes('DONE')) status = 'DONE';
        else if (statusRaw.includes('PROGRESS') || statusRaw.includes('PROGRES')) status = 'PROGRESS';
        else if (statusRaw.includes('READY')) status = 'READY';
        else if (statusRaw.includes('REKAP')) status = 'SUDAH DIREKAP';
        const targetNum = Number(getVal('target_count', ['target akun', 'target', 'qty', 'col_3']));
        const target_count = (!isNaN(targetNum) && targetNum > 0) ? targetNum : Math.max(1, reviewer_accounts.length || 1);
        const created_at = getVal('created_at', ['tanggal', 'date', 'col_7']) || new Date().toISOString();
        const created_by = getVal('created_by', ['admin by', 'admin', 'col_11']);

        processedReviews.push({
          id, client_name, store_name, review_type, maps_link, reviewer_accounts,
          notes, proof_link, status, target_count, created_at, created_by
        });
      }

      // Parse Shopee / KELOLADATA Rows (supporting both KELOLADATA headers and existing shopee_orders headers)
      const parseShopeeLikeRows = (sourceRows: any[], sourceTabLabel: string) => {
        for (const sRow of sourceRows) {
          const getSVal = (exactKeys: string[], fallbackKeywords: string[] = [], excludeKeywords: string[] = []): string => {
            for (const exactKey of exactKeys) {
              for (const k of Object.keys(sRow)) {
                if (k.trim().toLowerCase() === exactKey.toLowerCase()) {
                  const val = sRow[k];
                  if (val !== undefined && val !== null && String(val).trim() !== '') {
                    return String(val).trim();
                  }
                }
              }
            }
            for (const kw of fallbackKeywords) {
              for (const k of Object.keys(sRow)) {
                const kl = k.toLowerCase();
                if (
                  (kl === kw.toLowerCase() || kl.includes(kw.toLowerCase())) &&
                  !excludeKeywords.some((ex) => kl.includes(ex.toLowerCase()))
                ) {
                  const val = sRow[k];
                  if (val !== undefined && val !== null && String(val).trim() !== '') {
                    return String(val).trim();
                  }
                }
              }
            }
            return '';
          };

          const rawId = getSVal(['id', 'row_id'], ['row_id']);
          const rawOrderNo = getSVal(['no order', 'no. order', 'nomor order', 'work_order', 'work order', 'wo'], ['no order', 'nomor order', 'work order'], ['order_type']);
          const rawStore = getSVal(['store_name', 'nama toko', 'store', 'toko'], ['nama toko', 'store', 'toko']);
          const rawBuyer = getSVal(['buyer_name', 'nama klien', 'klien', 'pembeli', 'buyer'], ['nama klien', 'klien', 'pembeli', 'buyer']);
          const rawTarget = getSVal(['target_link', 'link target', 'target link', 'no target', 'nomor target', 'nomer target', 'link'], ['target link', 'link target', 'no target', 'target'], ['link bukti', 'bukti', 'proof']);

          if (!rawId && !rawOrderNo && !rawStore && !rawBuyer && !rawTarget) continue;

          const service_type = getSVal(['service_type', 'jenis jasa', 'tipe jasa', 'spam', 'jasa', 'layanan'], ['service', 'jasa', 'layanan', 'spam']) || 'SPAM_WA';
          const order_type_raw = getSVal(['order_type', 'tipe order']);
          const isSosmed = isSosmedRow({
            orderTypeRaw: order_type_raw,
            serviceType: service_type,
            targetLink: rawTarget,
            sourceTab: sourceTabLabel,
          });
          if (sourceTabLabel === 'KELOLADATA' && !isSosmed && !service_type.toUpperCase().includes('SPAM')) {
            continue;
          }

          const id = rawId || ('shp-' + Date.now().toString().slice(-6) + Math.floor(Math.random() * 1000));
          const store_name = rawStore || 'Toko Shopee';
          const buyer_name = rawBuyer || 'Pembeli';
          const qtyStr = getSVal(['quantity', 'qty', 'jumlah', 'jumlah unit', 'slot', 'order'], ['qty', 'jumlah', 'quantity'], ['no order', 'nomor order', 'work order', 'order_type']);
          const qtyNum = Number(String(qtyStr).replace(/[^\d]/g, ''));
          const quantity = (!isNaN(qtyNum) && qtyNum > 0) ? qtyNum : 1;
          const target_link = rawTarget || '';
          const statusRaw = (getSVal(['status kerja', 'status'], ['status kerja', 'progres'], ['bayar', 'payment']) || 'PROGRESS').toUpperCase();
          let status: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE' = 'PROGRESS';
          if (statusRaw.includes('DONE') || statusRaw.includes('SELESAI')) status = 'DONE';
          else if (statusRaw.includes('PENDING')) status = 'PENDING';
          else if (statusRaw.includes('READY')) status = 'READY';
          else if (statusRaw.includes('REKAP')) status = 'SUDAH DIREKAP';
          const worker_id = getSVal(['worker_id', 'worker', 'pekerja'], ['worker', 'pekerja']);
          const work_order = rawOrderNo || '';
          const notes = getSVal(['notes', 'catatan', 'keterangan', 'alasan'], ['catatan', 'keterangan', 'alasan']);
          const formatted_text = getSVal(['formatted_text']) || `Pesanan ${service_type} - Toko ${store_name} - ${buyer_name}`;
          const created_by = getSVal(['created_by', 'admin by', 'admin', 'inputer'], ['admin', 'inputer']) || 'adminshp1';
          const rawDate = getSVal(['created_at', 'tanggal wib', 'tanggal', 'tgl', 'date'], ['tanggal', 'date']);
          const parsedDate = parseFlexibleWibDate(rawDate);
          const created_at = parsedDate.isoTimestamp || rawDate || new Date().toISOString();
          const order_type: 'REPORT_ALL_SOSMED' | 'SPAM_WA' =
            order_type_raw === 'REPORT_ALL_SOSMED' || isSosmed || service_type.toUpperCase().includes('REPORT')
              ? 'REPORT_ALL_SOSMED'
              : 'SPAM_WA';

          processedShopee.push({
            id,
            order_type,
            store_name, buyer_name, service_type, quantity, target_link, status,
            worker_id, work_order, notes, created_by, created_at,
            formatted_text
          });
        }
      };

      if (shopeeRows.length > 0) {
        parseShopeeLikeRows(shopeeRows, shopeeRows === keloladataRows ? 'KELOLADATA' : 'shopee_orders');
      }
    }

    if (processedReviews.length === 0 && processedShopee.length === 0) {
      return res.status(400).json({
        error: 'Tidak ada baris data ulasan maps_orders atau pesanan shopee_orders yang dapat ditarik. Pastikan hak akses Spreadsheet disetel ke "Siapa saja yang memiliki link (Pelihat/Viewer)".'
      });
    }

    // SIMPAN KE DATABASE (GANTI DENGAN DATA TERBARU HASIL PARSING SHEET)
    const db = readDatabase();
    db.maps_reviews = processedReviews;
    db.shopee_orders = processedShopee;

    writeDatabase(db);

    return res.json({
      success: true,
      message: `Berhasil menarik total ${processedReviews.length + processedShopee.length} pesanan (${processedReviews.length} Maps Reviews & ${processedShopee.length} Shopee Orders)! (${syncMethod})`,
      totalSynced: processedReviews.length + processedShopee.length,
      totalMaps: processedReviews.length,
      totalShopee: processedShopee.length
    });
  } catch (err: any) {
    console.error('Sync from URL error:', err);
    return res.status(500).json({ error: 'Gagal menyinkronkan dari Google Spreadsheet: ' + err.message });
  }
});

// 5.3 PUSH SINGLE RECORD KE GOOGLE SPREADSHEET VIA APPS SCRIPT WEBHOOK
app.post('/api/sheets/push-single', requireAuth, async (req, res) => {
  try {
    const { webhookUrl, type, action, payload, no_order, status, statusBaru, sheet_name } = req.body;
    const url = (webhookUrl || '').trim();
    if (!url || !isSafeGoogleScriptWebhookUrl(url)) {
      return res.status(400).json({ error: 'URL Webhook Google Apps Script tidak valid atau tidak diizinkan. Hanya https://script.google.com/macros/s/... yang diperbolehkan.' });
    }

    const item = payload || req.body;
    const effectiveNoOrder = no_order || item.no_order || item.id || item.row_id || (item.payload && (item.payload.id || item.payload.no_order));
    const effectiveStatus = status || statusBaru || item.status || item.statusBaru || item.status_pembayaran || (item.payload && (item.payload.status || item.payload.payment_status));
    const effectiveSheet = sheet_name || item.sheet_name || item.sheet || (type === 'shopee_order' || type === 'shopee_orders' ? 'shopee_orders' : (type === 'maps_review' || type === 'maps_orders' ? 'maps_orders' : 'orders'));

    const postBody = {
      no_order: effectiveNoOrder,
      id: effectiveNoOrder,
      row_id: effectiveNoOrder,
      status: effectiveStatus,
      statusBaru: effectiveStatus,
      status_pembayaran: effectiveStatus,
      sheet_name: effectiveSheet,
      sheet: effectiveSheet,
      type: type || 'maps_orders',
      action: action || 'update',
      notes: sanitizeText(item.notes || (item.payload && item.payload.notes) || ''),
      reviewer_accounts: item.reviewer_accounts || (item.payload && item.payload.reviewer_accounts) || '',
      proof_link: sanitizeText(item.proof_link || (item.payload && item.payload.proof_link) || '', 1000),
      worker_id: sanitizeText(item.worker_id || (item.payload && item.payload.worker_id) || '', 100),
      work_order: sanitizeText(item.work_order || (item.payload && item.payload.work_order) || '', 100),
      target_count: item.target_count || (item.payload && item.payload.target_count),
      payload: item
    };

    const gRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(postBody)
    });

    const text = await gRes.text();
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch (e) {}

    return res.json({
      success: true,
      message: 'Perubahan berhasil dikirim ke Google Spreadsheet!',
      result: parsed || text.slice(0, 150)
    });
  } catch (err: any) {
    console.error('Push single error:', err);
    return res.status(500).json({ error: 'Gagal mengirim update ke Google Spreadsheet.' });
  }
});

// 5.4 PUSH BATCH / TRANSAKSI KE GOOGLE SPREADSHEET VIA APPS SCRIPT WEBHOOK (SERVER PROXY)
app.post('/api/sheets/push-batch', requireAuth, async (req, res) => {
  try {
    const { webhookUrl, reviews } = req.body;
    const url = (webhookUrl || '').trim() || 'https://script.google.com/macros/s/AKfycbzeu460eHLYqtLmJnBo9-eFGzqxV8zWK1AOuubiFHy0HNoJZ-t5J0q3CQkkY-IurTiahA/exec';
    
    if (!isSafeGoogleScriptWebhookUrl(url)) {
      return res.status(400).json({ error: 'URL Webhook Google Apps Script tidak valid. Hanya domain resmi script.google.com yang diizinkan.' });
    }

    let itemsToSend = reviews;
    if (!itemsToSend || !Array.isArray(itemsToSend) || itemsToSend.length === 0) {
      const db = readDatabase();
      itemsToSend = db.maps_reviews || [];
    }

    const formattedReviews = itemsToSend.map((r: any) => ({
      ...r,
      reviewer_accounts_json: r.reviewer_accounts 
        ? (Array.isArray(r.reviewer_accounts) ? JSON.stringify(r.reviewer_accounts) : String(r.reviewer_accounts))
        : '[]'
    }));

    const payload = {
      type: 'maps_orders',
      action: 'sync_all',
      timestamp: new Date().toISOString(),
      reviews: formattedReviews
    };

    const gRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload)
    });

    const text = await gRes.text();

    if (text.includes('Script function not found: doPost') || text.includes('Script function not found')) {
      return res.status(400).json({
        success: false,
        error: 'Google Apps Script belum memiliki fungsi doPost. Silakan buka menu Ekstensi -> Apps Script di Google Sheets Anda, salin kode Apps Script yang disediakan di modal panduan website, lalu deploy ulang sebagai Web App (Akses: Siapa Saja).'
      });
    }

    let parsedResponse = null;
    try {
      parsedResponse = JSON.parse(text);
    } catch (e) {}

    return res.json({
      success: true,
      message: `Berhasil mengirim ${formattedReviews.length} data ke Google Spreadsheet!`,
      count: formattedReviews.length,
      googleResponse: parsedResponse || text.slice(0, 200)
    });
  } catch (err: any) {
    console.error('Push batch error:', err);
    return res.status(500).json({ error: 'Gagal mengirim data ke Apps Script.' });
  }
});

// 5.5 TEST KONEKSI APPS SCRIPT WEBHOOK
app.post('/api/sheets/test-webhook', requireAuth, async (req, res) => {
  try {
    const { webhookUrl } = req.body;
    const url = (webhookUrl || '').trim();
    if (!url || !isSafeGoogleScriptWebhookUrl(url)) {
      return res.status(400).json({ error: 'Mohon masukkan URL Webhook Google Apps Script yang valid (https://script.google.com/macros/s/...).' });
    }

    const testPayload = {
      type: 'test',
      action: 'ping',
      timestamp: new Date().toISOString()
    };

    const gRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(testPayload)
    });

    const text = await gRes.text();

    if (text.includes('Script function not found: doPost') || text.includes('Script function not found')) {
      return res.json({
        online: false,
        hasDoPost: false,
        message: 'Google Apps Script ditemukan, tetapi FUNGSI doPost TIDAK DITEMUKAN. Salin kode terbaru dari Website dan Deploy ulang sebagai Web App.'
      });
    }

    return res.json({
      online: true,
      hasDoPost: true,
      message: 'Koneksi ke Google Apps Script Webhook berhasil dan siap digunakan!'
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Gagal menguji webhook: ' + err.message });
  }
});

// 5.6 WEBHOOK UNTUK REAL-TIME 2-WAY SYNC DARI GOOGLE APPS SCRIPT (onEdit / BOT WA SHEETS)
app.post('/api/sheets/webhook', async (req, res) => {
  try {
    const body = req.body || {};
    const {
      type,
      sheet_name,
      row_id,
      no_order,
      status,
      status_kerja,
      reviewer_accounts,
      proof_link,
      notes,
      target_count,
      worker_id,
      worker,
      work_order,
      target_link,
      no_target,
      store_name,
      buyer_name,
      service_type,
      admin,
      quantity,
      tanggal,
    } = body;

    const effectiveNoOrder = no_order || work_order || '';
    const effectiveTarget = target_link || no_target || '';
    const isBotSheetType =
      type === 'shopee_orders' ||
      type === 'REPORT_ALL_SOSMED' ||
      type === 'SPAM_WA' ||
      type === 'JASA_SPAM_WHATSAPP' ||
      String(sheet_name || '').toUpperCase() === 'REPORT ALL SOSMED' ||
      String(sheet_name || '').toUpperCase() === 'JASA SPAM WHATSAPP' ||
      String(row_id || '').startsWith('shp-');

    if (!row_id && !(isBotSheetType && (effectiveNoOrder || effectiveTarget || (store_name && buyer_name)))) {
      return res.status(400).json({ error: 'row_id atau identitas order (no_order / target / store+buyer) wajib disertakan.' });
    }

    const db = readDatabase();

    if (isBotSheetType) {
      if (!db.shopee_orders) db.shopee_orders = [];
      const updatePayload: any = {};
      if (status !== undefined && String(status).trim() !== '') updatePayload.status = status;
      const incomingWorker = worker_id !== undefined ? worker_id : worker;
      const cleanedWorker = cleanWorkerValue(incomingWorker !== undefined ? String(incomingWorker) : '');
      if (incomingWorker !== undefined) {
        updatePayload.worker_id = cleanedWorker;
      }
      if (effectiveNoOrder) updatePayload.work_order = String(effectiveNoOrder).trim();
      if (notes !== undefined && String(notes).trim() !== '') updatePayload.notes = notes;

      let targetOrderId = String(row_id || '').trim();
      const adapter = createSupabaseImportAdapter();
      const sheetOrderType: 'REPORT_ALL_SOSMED' | 'SPAM_WA' =
        type === 'SPAM_WA' ||
        type === 'JASA_SPAM_WHATSAPP' ||
        String(sheet_name || '').toUpperCase().includes('SPAM') ||
        Boolean(no_target)
          ? 'SPAM_WA'
          : 'REPORT_ALL_SOSMED';

      if (!targetOrderId || !targetOrderId.startsWith('shp-')) {
        try {
          const liveOrders = await adapter.fetchExistingOrders();
          const matched = matchWebhookShopeeOrder(liveOrders, {
            row_id: targetOrderId,
            no_order: effectiveNoOrder,
            work_order: work_order,
            target_link: target_link,
            no_target: no_target,
            store_name: store_name,
            buyer_name: buyer_name,
            quantity: quantity,
            tanggal: tanggal,
            order_type: sheetOrderType,
          });
          if (matched) {
            targetOrderId = matched.id;
            if (matched.work_order && !effectiveNoOrder) {
              delete updatePayload.work_order;
            }
          }
        } catch (matchErr) {
          console.warn('Webhook live Supabase lookup warning:', matchErr);
        }
      }

      // Sheet-first order: create automatically in Supabase + db.json if unmatched and eligible
      if (!targetOrderId && (store_name || effectiveNoOrder)) {
        const parsedDate = parseFlexibleWibDate(tanggal || '');
        const wibDate = parsedDate.wibDate;
        const canAutoCreate = !wibDate || wibDate >= DEFAULT_AUTO_CREATE_FROM_WIB;
        if (canAutoCreate) {
          const parsedQty = parseInt(String(quantity || '').replace(/[^\d]/g, ''), 10) || 1;
          const detId = buildBotSheetDeterministicId({
            sheetTab: sheet_name || (sheetOrderType === 'SPAM_WA' ? 'JASA SPAM WHATSAPP' : 'REPORT ALL SOSMED'),
            sheetOrderNo: String(effectiveNoOrder || ''),
            wibDate,
            storeName: String(store_name || ''),
            buyerName: String(buyer_name || ''),
            targetLink: String(effectiveTarget || ''),
            quantity: parsedQty,
          });
          const effectiveService = String(service_type || '').trim() || (sheetOrderType === 'SPAM_WA' ? 'Chat' : 'Report Sosmed');
          const statusSrc = String(status || status_kerja || '').trim().toUpperCase();
          let resolvedStatus: 'PENDING' | 'PROGRESS' | 'READY' | 'SUDAH DIREKAP' | 'DONE' = 'READY';
          if (statusSrc.includes('DONE') || statusSrc.includes('SELESAI')) resolvedStatus = 'DONE';
          else if (statusSrc.includes('REKAP')) resolvedStatus = 'SUDAH DIREKAP';
          else if (statusSrc.includes('PROGRESS') || statusSrc.includes('PROGRES')) resolvedStatus = 'PROGRESS';
          else if (statusSrc.includes('PENDING')) resolvedStatus = 'PENDING';

          const newOrder: ShopeeOrder = {
            id: detId,
            order_type: sheetOrderType,
            store_name: String(store_name || '').trim() || 'UMUM',
            buyer_name: String(buyer_name || '').trim() || '-',
            service_type: effectiveService,
            quantity: parsedQty,
            target_link: String(effectiveTarget || '').trim() || '-',
            notes: String(notes || '').trim(),
            formatted_text: buildFormattedShopeeText({
              orderType: sheetOrderType,
              storeName: String(store_name || '').trim() || 'UMUM',
              buyerName: String(buyer_name || '').trim() || '-',
              serviceType: effectiveService,
              quantity: parsedQty,
              targetLink: String(effectiveTarget || '').trim() || '-',
              notes: String(notes || '').trim(),
            }),
            worker_id: cleanedWorker,
            work_order: String(effectiveNoOrder || '').trim(),
            status: resolvedStatus,
            created_by: normalizeAdminCreator(String(admin || '')),
            created_at: parsedDate.isoTimestamp || (wibDate ? `${wibDate}T08:00:00+07:00` : new Date().toISOString()),
          };

          const writer = adapter.insertBotShopeeOrder
            ? adapter.insertBotShopeeOrder.bind(adapter)
            : adapter.insertShopeeOrder.bind(adapter);
          const createRes = await writer(newOrder);
          if (!createRes.error || createRes.duplicate) {
            clearServerSupabaseCache('shopee_orders');
            clearServerSupabaseCache('shopee-orders');
            if (!db.shopee_orders.some((s: any) => s.id === detId)) {
              db.shopee_orders.unshift(newOrder);
              writeDatabase(db);
            }
            return res.json({
              success: true,
              created: !createRes.duplicate,
              matchedOrderId: detId,
              message: `Webhook: Pesanan sheet-first ${effectiveNoOrder || detId} otomatis ditulis ke Web GM.`,
            });
          }
        }
      }

      if (targetOrderId && supabase && !serverSupabaseFailed) {
        for (const tbl of ['shopee_orders', 'shopee-orders']) {
          try {
            const { error } = await supabase
              .from(tbl)
              .update(updatePayload)
              .eq('id', targetOrderId);
            if (!error) {
              clearServerSupabaseCache(tbl);
              break;
            }
          } catch {}
        }
      }

      if (targetOrderId) {
        const idx = db.shopee_orders.findIndex((s: any) => s.id === targetOrderId);
        if (idx !== -1) {
          db.shopee_orders[idx] = { ...db.shopee_orders[idx], ...updatePayload };
          writeDatabase(db);
        }
      }

      return res.json({
        success: true,
        matchedOrderId: targetOrderId || null,
        message: targetOrderId
          ? `Webhook: Order ${targetOrderId} berhasil diperbarui (Worker: ${updatePayload.worker_id || '-'}).`
          : 'Webhook diterima, namun order yang cocok belum ditemukan di database.',
      });
    } else {
      const cleanAccounts = reviewer_accounts !== undefined ? parseServerReviewerAccounts(reviewer_accounts) : undefined;
      const updatePayload: any = {};
      if (status !== undefined) updatePayload.status = status;
      if (cleanAccounts !== undefined) updatePayload.reviewer_accounts = cleanAccounts;
      if (proof_link !== undefined) updatePayload.proof_link = proof_link;
      if (notes !== undefined) updatePayload.notes = notes;
      if (target_count !== undefined) updatePayload.target_count = Number(target_count);
      updatePayload.updated_at = new Date().toISOString();

      if (!db.maps_reviews) db.maps_reviews = [];
      const idx = db.maps_reviews.findIndex((m: any) => m.id === row_id);
      if (idx !== -1) {
        db.maps_reviews[idx] = { ...db.maps_reviews[idx], ...updatePayload };
        writeDatabase(db);
      }

      return res.json({ success: true, message: `Webhook: Baris Maps ${row_id} berhasil diperbarui.` });
    }
  } catch (err: any) {
    console.error('Webhook error:', err);
    res.status(500).json({ error: 'Webhook processing error: ' + err.message });
  }
});

// --- VITE DEV / PRODUCTION INTERACTION ---
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa'
    });
    app.use(vite.middlewares);
    console.log('Vite server running in Middleware mode (development)');
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
        } else if (filePath.includes('/assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      }
    }));
    app.get('*', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distPath, 'index.html'));
    });
    console.log('Serving production static build from /dist');
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`GM AGENCY Server listening on http://${HOST}:${PORT}`);
    void webOrdersStore.listOrders().catch((err) => {
      console.warn('[WebOrders] Startup cloud sync warning:', err?.message || err);
    });
    if (process.env.NODE_ENV === 'production' && hasPrivateWorkerSheets()) {
      const syncWorkers = () => {
        void getWorkerAutoSync().catch(error => console.warn('Background worker sync warning:', error?.message || error));
      };
      syncWorkers();
      const timer = setInterval(syncWorkers, WORKER_AUTO_SYNC_INTERVAL_MS);
      timer.unref();
      server.once('close', () => clearInterval(timer));
    }
  });

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[Server] Port ${PORT} already in use. Awaiting process reuse...`);
    } else {
      console.error('[Server] Fatal server error:', err);
    }
  });
}

startServer();
