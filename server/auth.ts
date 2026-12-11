import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { createClient } from '@supabase/supabase-js';

dotenv.config();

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

const supabaseAuthClient = (rawSupabaseUrl && rawSupabaseKey) ? createClient(sanitizeSupabaseUrl(rawSupabaseUrl), sanitizeSupabaseKey(rawSupabaseKey), {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
}) : null;

export interface AuthPayload {
  username: string;
  role: 'admin' | 'adminshp' | 'finance' | 'worker';
  name: string;
  slot?: string;
  inputer?: string;
  iat?: number;
  exp?: number;
}

export const getSlotIndicatorName = (slot?: string): string => {
  if (!slot) return 'owner';
  const clean = slot.trim().toLowerCase();
  if (clean === 'from web' || clean === 'from_web' || clean === 'web') return 'From Web';
  if (clean === 'adminshp1' || clean === 'adminera' || clean === 'era' || clean === 'adminera@gmail.com') return 'era';
  if (clean === 'adminshp2' || clean === 'admincika' || clean === 'cika' || clean === 'admincika@gmail.com') return 'cika';
  if (clean === 'adminshp3' || clean === 'adminvira' || clean === 'vira' || clean === 'adminvira@gmail.com') return 'vira';
  if (clean === 'adminshp4' || clean === 'adminarok' || clean === 'arok' || clean === 'adminali' || clean === 'ali' || clean === 'fadhluali' || clean === 'adminarok@gmail.com' || clean === 'adminali@gmail.com') return 'arok';
  if (clean === 'admin' || clean === 'gmowner' || clean === 'owner' || clean === 'gmowner@gmail.com') return 'owner';
  return clean;
};

export interface AuthenticatedRequest extends Request {
  user?: AuthPayload;
}

export function resolveAuthPayloadFromSupabaseUser(supaUser: { email?: string | null; user_metadata?: any }, fallbackEmail = ''): AuthPayload {
  const email = (supaUser?.email || fallbackEmail || '').toLowerCase().trim();
  const meta = (supaUser?.user_metadata || {}) as any;

  let matchedRole: 'admin' | 'adminshp' | 'finance' | 'worker' = 'adminshp';
  let matchedSlot: string | undefined = undefined;
  let matchedName = 'Admin SHP';
  let matchedUsername = email.split('@')[0] || 'user';

  if (email.includes('adminera') || email.includes('era') || meta.slot === 'adminshp1') {
    matchedRole = 'adminshp';
    matchedSlot = 'adminshp1';
    matchedName = 'Admin Era';
    matchedUsername = 'adminera';
  } else if (email.includes('admincika') || email.includes('cika') || meta.slot === 'adminshp2') {
    matchedRole = 'adminshp';
    matchedSlot = 'adminshp2';
    matchedName = 'Admin Cika';
    matchedUsername = 'admincika';
  } else if (email.includes('adminvira') || email.includes('vira') || meta.slot === 'adminshp3') {
    matchedRole = 'adminshp';
    matchedSlot = 'adminshp3';
    matchedName = 'Admin Vira';
    matchedUsername = 'adminvira';
  } else if (email.includes('adminarok') || email.includes('arok') || email.includes('adminali') || email.includes('ali') || email.includes('fadhluali') || meta.slot === 'adminshp4') {
    matchedRole = 'adminshp';
    matchedSlot = 'adminshp4';
    matchedName = 'Admin Arok';
    matchedUsername = 'adminarok';
  } else if (meta.role === 'finance' || email.includes('finance')) {
    matchedRole = 'finance';
    matchedName = 'Finance & Owner';
    matchedUsername = 'finance';
  } else if (meta.role === 'worker' || email.startsWith('worker')) {
    matchedRole = 'worker';
    matchedName = meta.name || matchedUsername;
  } else if (
    meta.role === 'admin' ||
    meta.role === 'owner' ||
    email.includes('gmadmin') ||
    email.includes('superadmin') ||
    email.includes('gmowner') ||
    email.includes('owner') ||
    email === 'admin@gmail.com' ||
    email === 'gmowner@gmail.com' ||
    (!email.includes('shp') && email.startsWith('admin'))
  ) {
    matchedRole = 'admin';
    matchedName = 'Super Admin GM (Owner)';
    matchedUsername = 'admin';
  }

  const inputerIdentity = matchedRole === 'admin'
    ? 'owner'
    : (matchedSlot ? getSlotIndicatorName(matchedSlot) : getSlotIndicatorName(email));

  return {
    username: matchedUsername,
    role: matchedRole,
    name: matchedName,
    slot: matchedSlot,
    inputer: inputerIdentity,
  };
}

export async function resolveRegisteredSupabaseRole(user: {
  id: string;
  email?: string | null;
  user_metadata?: unknown;
}): Promise<AuthPayload> {
  if (!supabaseAuthClient) throw new Error('Supabase Auth belum tersedia.');
  const { data, error } = await supabaseAuthClient
    .from('user_roles')
    .select('role,username,slot,display_name')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) throw error;
  if (!data || !['admin', 'adminshp', 'finance', 'worker'].includes(data.role)) {
    return resolveAuthPayloadFromSupabaseUser(user);
  }

  const role: AuthPayload['role'] = data.role;
  const username = data.username || user.email?.split('@')[0] || 'user';
  const slot = role === 'admin' ? undefined : data.slot || undefined;
  return {
    username,
    role,
    name: data.display_name || username,
    slot,
    inputer: role === 'admin' ? 'owner' : getSlotIndicatorName(slot || username),
  };
}

const JWT_SECRET = process.env.JWT_SECRET || 'gm-agency-jwt-secure-auth-secret-key-2026';
const TOKEN_EXPIRY = '8h';

// Default pre-computed bcrypt hashes (empty by default - all credentials managed via Supabase Auth)
const DEFAULT_HASHES: Record<string, string> = {};

// Path to persistent auth overrides (e.g. updated passwords by super admin)
const AUTH_OVERRIDES_FILE = path.join(process.cwd(), 'src', 'data', 'auth_overrides.json');

function getAuthOverrides(): Record<string, string> {
  try {
    if (fs.existsSync(AUTH_OVERRIDES_FILE)) {
      const content = fs.readFileSync(AUTH_OVERRIDES_FILE, 'utf-8');
      return JSON.parse(content);
    }
  } catch (err) {
    console.error('Failed to read auth overrides file:', err);
  }
  return {};
}

export function saveAuthOverride(usernameKey: string, newHash: string) {
  try {
    const overrides = getAuthOverrides();
    overrides[usernameKey.toLowerCase().trim()] = newHash;
    const dir = path.dirname(AUTH_OVERRIDES_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(AUTH_OVERRIDES_FILE, JSON.stringify(overrides, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save auth override:', err);
  }
}

// User registry and metadata
interface UserAccountDef {
  username: string;
  aliases: string[];
  role: 'admin' | 'adminshp' | 'finance' | 'worker';
  name: string;
  slot?: string;
  envVar: string;
  defaultHashKey: string;
}

const USER_ACCOUNTS: UserAccountDef[] = [
  {
    username: 'admin',
    aliases: ['superadmin', 'gmadmin', 'admin@gmail.com', 'gmadmin@gmail.com', 'gmowner', 'gmowner@gmail.com', 'owner'],
    role: 'admin',
    name: 'Super Admin GM (Owner)',
    envVar: 'ADMIN_PASSWORD_HASH',
    defaultHashKey: 'admin',
  },
  {
    username: 'gmowner',
    aliases: ['gmowner@gmail.com', 'owner'],
    role: 'admin',
    name: 'Super Admin GM (Owner)',
    envVar: 'ADMIN_PASSWORD_HASH',
    defaultHashKey: 'gmowner',
  },
  {
    username: 'adminera',
    aliases: ['adminshp1', 'adminera@gmail.com', 'adminshp1@gmail.com', 'era'],
    role: 'adminshp',
    name: 'Admin Era (SHP 1)',
    slot: 'adminshp1',
    envVar: 'ADMINSHP1_PASSWORD_HASH',
    defaultHashKey: 'adminera',
  },
  {
    username: 'admincika',
    aliases: ['adminshp2', 'admincika@gmail.com', 'adminshp2@gmail.com', 'cika'],
    role: 'adminshp',
    name: 'Admin Cika (SHP 2)',
    slot: 'adminshp2',
    envVar: 'ADMINSHP2_PASSWORD_HASH',
    defaultHashKey: 'admincika',
  },
  {
    username: 'adminvira',
    aliases: ['adminshp3', 'adminvira@gmail.com', 'adminshp3@gmail.com', 'vira'],
    role: 'adminshp',
    name: 'Admin Vira (SHP 3)',
    slot: 'adminshp3',
    envVar: 'ADMINSHP3_PASSWORD_HASH',
    defaultHashKey: 'adminvira',
  },
  {
    username: 'adminarok',
    aliases: ['adminshp4', 'adminarok@gmail.com', 'adminshp4@gmail.com', 'arok', 'adminali', 'ali', 'adminali@gmail.com', 'fadhluali'],
    role: 'adminshp',
    name: 'Admin Arok (SHP 4)',
    slot: 'adminshp4',
    envVar: 'ADMINSHP4_PASSWORD_HASH',
    defaultHashKey: 'adminarok',
  },
  {
    username: 'finance',
    aliases: ['gmfinance', 'owner'],
    role: 'finance',
    name: 'Finance & Owner',
    envVar: 'FINANCE_PIN_HASH',
    defaultHashKey: 'finance',
  },
];

/**
 * Resolves the active bcrypt hash for a user account:
 * 1. Checks file overrides (if super admin changed credentials via UI)
 * 2. Checks process.env variable
 * 3. Falls back to secure default hash
 */
export function getActiveHashForUser(user: UserAccountDef): string {
  const overrides = getAuthOverrides();
  const overrideHash = overrides[user.username.toLowerCase()] || (user.slot && overrides[user.slot.toLowerCase()]);
  if (overrideHash) return overrideHash;

  const envVal = process.env[user.envVar];
  if (envVal && envVal.trim().startsWith('$2')) {
    return envVal.trim();
  }

  return DEFAULT_HASHES[user.defaultHashKey] || '';
}

/* ========================================================================= */
/* TAHAP 2: RATE LIMITING (Max 5 failed attempts in 15 minutes per IP/user) */
/* ========================================================================= */
interface AttemptRecord {
  count: number;
  firstAttempt: number;
  blockedUntil?: number;
}

const loginAttempts = new Map<string, AttemptRecord>();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const BLOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes

// Clean up old entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, rec] of loginAttempts.entries()) {
    if (rec.blockedUntil && rec.blockedUntil < now) {
      loginAttempts.delete(key);
    } else if (!rec.blockedUntil && now - rec.firstAttempt > WINDOW_MS) {
      loginAttempts.delete(key);
    }
  }
}, 5 * 60 * 1000);

function getRateLimitKey(ip: string, username: string): string {
  const cleanIp = (ip || 'unknown').replace(/^.*:/, ''); // normalize IPv6 if needed
  return `${cleanIp}:${username.toLowerCase().trim()}`;
}

export function checkRateLimit(ip: string, username: string): { isBlocked: boolean; retryAfterSeconds?: number; attemptsLeft?: number } {
  const key = getRateLimitKey(ip, username);
  const now = Date.now();
  const record = loginAttempts.get(key);

  if (!record) {
    return { isBlocked: false, attemptsLeft: MAX_ATTEMPTS };
  }

  if (record.blockedUntil && record.blockedUntil > now) {
    const retryAfterSeconds = Math.ceil((record.blockedUntil - now) / 1000);
    return { isBlocked: true, retryAfterSeconds };
  }

  // Window expired, reset
  if (now - record.firstAttempt > WINDOW_MS) {
    loginAttempts.delete(key);
    return { isBlocked: false, attemptsLeft: MAX_ATTEMPTS };
  }

  return { isBlocked: false, attemptsLeft: Math.max(0, MAX_ATTEMPTS - record.count) };
}

export function recordFailedAttempt(ip: string, username: string): { isBlocked: boolean; retryAfterSeconds?: number; attemptsLeft: number } {
  const key = getRateLimitKey(ip, username);
  const now = Date.now();
  let record = loginAttempts.get(key);

  if (!record || (now - record.firstAttempt > WINDOW_MS && !record.blockedUntil)) {
    record = { count: 1, firstAttempt: now };
  } else {
    record.count += 1;
  }

  if (record.count >= MAX_ATTEMPTS) {
    record.blockedUntil = now + BLOCK_DURATION_MS;
    loginAttempts.set(key, record);
    return { isBlocked: true, retryAfterSeconds: Math.ceil(BLOCK_DURATION_MS / 1000), attemptsLeft: 0 };
  }

  loginAttempts.set(key, record);
  return { isBlocked: false, attemptsLeft: MAX_ATTEMPTS - record.count };
}

export function resetRateLimit(ip: string, username: string) {
  const key = getRateLimitKey(ip, username);
  loginAttempts.delete(key);
}

/* ========================================================================= */
/* TAHAP 1: AUTH HANDLERS & MIDDLEWARE                                       */
/* ========================================================================= */

/**
 * POST /api/auth/login handler
 */
export async function loginHandler(req: Request, res: Response): Promise<void> {
  try {
    const rawUsername = (req.body.username || '').toString().trim();
    const rawPassword = (req.body.password !== undefined ? req.body.password : req.body.pin || '').toString();
    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0] || req.socket.remoteAddress || '127.0.0.1';

    // Support PIN-only login for Finance
    let targetUsername = rawUsername;
    if (!targetUsername && req.body.pin) {
      targetUsername = 'finance';
    }

    if (!targetUsername || !rawPassword) {
      res.status(400).json({ error: 'Username dan password wajib diisi!' });
      return;
    }

    const normUser = targetUsername.toLowerCase();

    // Check rate limiter
    const rateCheck = checkRateLimit(clientIp, normUser);
    if (rateCheck.isBlocked) {
      const mins = Math.ceil((rateCheck.retryAfterSeconds || 60) / 60);
      res.status(429).json({
        error: `Terlalu banyak percobaan login yang gagal. Akses diblokir sementara selama ${mins} menit. Silakan coba lagi nanti.`,
        retryAfterSeconds: rateCheck.retryAfterSeconds,
      });
      return;
    }

    // 1. Primary Attempt: Supabase Auth (supports accounts created in Supabase Auth like adminali@gmail.com, adminera@gmail.com, etc.)
    if (supabaseAuthClient) {
      const candidateEmails: string[] = [];
      if (normUser.includes('@')) {
        candidateEmails.push(normUser);
      } else {
        if (normUser === 'adminera' || normUser === 'adminshp1' || normUser === 'era') {
          candidateEmails.push('adminera@gmail.com', 'adminshp1@gmail.com');
        } else if (normUser === 'admincika' || normUser === 'adminshp2' || normUser === 'cika') {
          candidateEmails.push('admincika@gmail.com', 'adminshp2@gmail.com');
        } else if (normUser === 'adminvira' || normUser === 'adminshp3' || normUser === 'vira') {
          candidateEmails.push('adminvira@gmail.com', 'adminshp3@gmail.com');
        } else if (normUser === 'adminarok' || normUser === 'arok' || normUser === 'adminshp4' || normUser === 'adminali' || normUser === 'ali' || normUser === 'fadhluali') {
          candidateEmails.push('adminarok@gmail.com', 'adminshp4@gmail.com', 'adminali@gmail.com');
        } else if (normUser === 'admin' || normUser === 'superadmin' || normUser === 'gmadmin' || normUser === 'gmowner' || normUser === 'owner') {
          candidateEmails.push('gmowner@gmail.com', 'admin@gmail.com', 'gmadmin@gmail.com', 'admin@gmagency.com');
        }
        candidateEmails.push(`${normUser}@gmail.com`);
      }

      for (const testEmail of candidateEmails) {
        try {
          const { data, error } = await supabaseAuthClient.auth.signInWithPassword({
            email: testEmail,
            password: rawPassword,
          });

          if (data?.user && !error) {
            const payload = await resolveRegisteredSupabaseRole(data.user);
            resetRateLimit(clientIp, normUser);

            const token = jwt.sign(payload, JWT_SECRET, { expiresIn: TOKEN_EXPIRY });

            res.json({
              success: true,
              token,
              user: payload,
              authSource: 'supabase_auth',
              expiresIn: TOKEN_EXPIRY,
            });
            return;
          }
        } catch (supaErr) {
          // Ignore and continue to next candidate or fallback
        }
      }
    }

    // 2. Secondary Attempt: Locate user definition in internal database / bcrypt hashes
    const userDef = USER_ACCOUNTS.find(
      (u) => u.username === normUser || u.aliases.includes(normUser) || (u.slot && u.slot === normUser)
    );

    if (!userDef) {
      const fail = recordFailedAttempt(clientIp, normUser);
      if (fail.isBlocked) {
        res.status(429).json({
          error: 'Terlalu banyak percobaan login yang gagal. Akun diblokir sementara selama 15 menit.',
          retryAfterSeconds: fail.retryAfterSeconds,
        });
        return;
      }
      res.status(401).json({
        error: `Username atau password salah! Sisa percobaan: ${fail.attemptsLeft}`,
      });
      return;
    }

    const targetHash = getActiveHashForUser(userDef);
    if (!targetHash) {
      res.status(500).json({ error: 'Konfigurasi kredensial server bermasalah.' });
      return;
    }

    // Verify bcrypt hash
    const isMatch = await bcrypt.compare(rawPassword, targetHash);
    if (!isMatch) {
      const fail = recordFailedAttempt(clientIp, normUser);
      if (fail.isBlocked) {
        res.status(429).json({
          error: 'Terlalu banyak percobaan login yang gagal. Akun diblokir sementara selama 15 menit.',
          retryAfterSeconds: fail.retryAfterSeconds,
        });
        return;
      }
      res.status(401).json({
        error: `Username atau password salah! Sisa percobaan: ${fail.attemptsLeft}`,
      });
      return;
    }

    // Password valid! Clear rate limiter
    resetRateLimit(clientIp, normUser);

    const inputerIdentity = userDef.role === 'admin' ? 'owner' : (userDef.slot ? getSlotIndicatorName(userDef.slot) : userDef.username);

    // Generate signed JWT token
    const payload: AuthPayload = {
      username: userDef.username,
      role: userDef.role,
      name: userDef.name,
      slot: userDef.slot,
      inputer: inputerIdentity,
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: TOKEN_EXPIRY });

    res.json({
      success: true,
      token,
      user: {
        username: userDef.username,
        role: userDef.role,
        name: userDef.name,
        slot: userDef.slot,
        inputer: inputerIdentity,
      },
      expiresIn: TOKEN_EXPIRY,
    });
  } catch (err: any) {
    console.error('Error during loginHandler:', err);
    res.status(500).json({ error: 'Terjadi kesalahan internal server saat login.' });
  }
}

/**
 * GET /api/auth/me handler
 */
export function meHandler(req: AuthenticatedRequest, res: Response): void {
  if (!req.user) {
    res.status(401).json({ valid: false, error: 'Unauthorized' });
    return;
  }
  res.json({ valid: true, user: req.user });
}

/**
 * Middleware to verify JWT token on sensitive routes
 */
export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Sesi tidak valid atau telah kedaluwarsa. Silakan login kembali.' });
    return;
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthPayload;
    req.user = decoded;
    next();
    return;
  } catch {
    // Fallback: verify Supabase Auth JWT issued by frontend loginWithBackend
    if (supabaseAuthClient) {
      try {
        const { data, error } = await supabaseAuthClient.auth.getUser(token);
        if (!error && data?.user) {
          req.user = await resolveRegisteredSupabaseRole(data.user);
          next();
          return;
        }
      } catch {}
    }
    res.status(401).json({ error: 'Unauthorized: Token autentikasi tidak valid atau sudah kedaluwarsa.' });
  }
}

/**
 * Middleware to require specific role
 */
export function requireRole(...allowedRoles: string[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    void requireAuth(req, res, () => {
      if (!req.user || !allowedRoles.includes(req.user.role)) {
        res.status(403).json({ error: 'Forbidden: Anda tidak memiliki izin untuk mengakses resource ini.' });
        return;
      }
      next();
    });
  };
}
