import { sign } from 'node:crypto';
import type { ParsedSheetTabResult } from './reportSosmedImport';

function sources() {
  return [
    { id: process.env.WORKER_BOT_SOSMED_SHEET_ID, tabName: 'REPORT ALL SOSMED' },
    { id: process.env.WORKER_BOT_WA_SHEET_ID, tabName: 'JASA SPAM WHATSAPP' },
  ].filter((entry): entry is { id: string; tabName: string } => Boolean(entry.id));
}

export function hasPrivateWorkerSheets() {
  return sources().length > 0 && Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
}

let cachedToken: { value: string; expiresAt: number } | undefined;

async function getToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.value;
  const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY || '{}');
  if (!credentials.client_email || !credentials.private_key) throw new Error('Service account Google Sheets belum lengkap.');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = [
    { alg: 'RS256', typ: 'JWT' },
    { iss: credentials.client_email, aud: 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', iat: now, exp: now + 3600 },
  ].map((value) => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
  const signature = sign('RSA-SHA256', Buffer.from(unsigned), credentials.private_key.replace(/\\n/g, '\n')).toString('base64url');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + signature }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json();
  if (!response.ok || typeof data.access_token !== 'string') throw new Error('Autentikasi Google Sheets gagal.');
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000 };
  return cachedToken.value;
}

export async function readPrivateWorkerSheets(): Promise<ParsedSheetTabResult[]> {
  const token = await getToken();
  return Promise.all(sources().map(async ({ id, tabName }) => {
    if (!/^[\w-]+$/.test(id)) throw new Error('ID spreadsheet worker tidak valid.');
    const range = encodeURIComponent("'KELOLADATA'!A1:Z");
    const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${range}`, {
      headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error(`Spreadsheet ${tabName} tidak bisa dibaca (HTTP ${response.status}).`);
    const data = await response.json();
    const [head, ...rows] = (data.values || []) as unknown[][];
    if (!head || !/^no\s*order$/i.test(String(head[1]).trim())) {
      throw new Error(`Kolom No Order tidak ditemukan di spreadsheet ${tabName}.`);
    }
    const cells = (row: unknown[]) => row.map((value) => String(value ?? ''));
    const headers = cells(head);
    headers[0] = 'Tanggal';
    return { tabName, headers, rows: rows.map((row, i) => ({ rowNumber: i + 2, cells: cells(row) })) };
  }));
}
