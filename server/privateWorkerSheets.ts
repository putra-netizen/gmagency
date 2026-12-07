import { createHash, sign } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import {
  cleanWorkerValue, compareLinks, detectColumns, diffCalendarDays, getServerSupabaseConfig,
  isBuyerCompatible, normalizeName, normalizeTargetLink, parseFlexibleWibDate,
  pickBlankTargetAssignmentOrder, readSheetQuantity, toWibDateString,
} from './reportSosmedImport';
import type { ExistingOrderRecord, ParsedSheetTabResult } from './reportSosmedImport';

function sources() {
  return [
    { id: process.env.WORKER_BOT_SOSMED_SHEET_ID, tabName: 'REPORT ALL SOSMED' },
    { id: process.env.WORKER_BOT_WA_SHEET_ID, tabName: 'JASA SPAM WHATSAPP' },
  ].filter((entry): entry is { id: string; tabName: string } => Boolean(entry.id));
}

export function hasPrivateWorkerSheets() {
  return sources().length > 0 && Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
}

let cachedToken: { value: string; expiresAt: number; write: boolean } | undefined;

async function getToken(write = false) {
  if (cachedToken && cachedToken.expiresAt > Date.now() && (!write || cachedToken.write)) return cachedToken.value;
  const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY || '{}');
  if (!credentials.client_email || !credentials.private_key) throw new Error('Service account Google Sheets belum lengkap.');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = [
    { alg: 'RS256', typ: 'JWT' },
    { iss: credentials.client_email, aud: 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/spreadsheets' + (write ? '' : '.readonly'), iat: now, exp: now + 3600 },
  ].map((value) => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
  const signature = sign('RSA-SHA256', Buffer.from(unsigned), credentials.private_key.replace(/\\n/g, '\n')).toString('base64url');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + signature }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json();
  if (!response.ok || typeof data.access_token !== 'string') throw new Error('Autentikasi Google Sheets gagal.');
  cachedToken = { value: data.access_token, write, expiresAt: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000 };
  return cachedToken.value;
}

function colLetter(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result || 'A';
}

export async function readPrivateWorkerSheets(orderType?: ExistingOrderRecord['order_type']): Promise<ParsedSheetTabResult[]> {
  const token = await getToken();
  const selected = sources().filter(({ tabName }) => !orderType || tabName === sourceTab(orderType));
  return Promise.all(selected.map(async ({ id, tabName }) => {
    if (!/^[\w-]+$/.test(id)) throw new Error('ID spreadsheet worker tidak valid.');
    const range = encodeURIComponent("'KELOLADATA'!A1:Z");
    const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${range}`, {
      headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error(`Spreadsheet ${tabName} tidak bisa dibaca (HTTP ${response.status}).`);
    const data = await response.json();
    const [head, ...rows] = (data.values || []) as unknown[][];
    const cells = (row: unknown[]) => row.map((value) => String(value ?? '').replace(/^\uFEFF/, ''));
    const headers = head ? cells(head) : [];
    const probeCols = detectColumns(headers);
    if (!head || (probeCols.noOrderIdx < 0 && !/^no\.?\s*order$/i.test(String(head[1] ?? '').trim()))) {
      throw new Error(`Kolom No Order tidak ditemukan di spreadsheet ${tabName}.`);
    }
    if (!headers[0] || probeCols.dateIdx < 0) {
      headers[0] = 'Tanggal';
    }
    return { tabName, headers, rows: rows.map((row, i) => ({ rowNumber: i + 2, cells: cells(row) })) };
  }));
}

function sourceTab(orderType: ExistingOrderRecord['order_type']) {
  return orderType === 'SPAM_WA' ? 'JASA SPAM WHATSAPP' : 'REPORT ALL SOSMED';
}

export type AssignmentField = 'work_order' | 'worker_id';

export class WorkerSheetConflict extends Error {}

export function findAssignmentRow(
  tab: ParsedSheetTabResult,
  order: ExistingOrderRecord,
  orders: ExistingOrderRecord[],
  options?: { hintNoOrder?: string }
) {
  const cols = detectColumns(tab.headers);
  if (cols.noOrderIdx < 0 || cols.workerIdx < 0) throw new Error('Kolom No Order atau Worker tidak tersedia.');
  const date = toWibDateString(order.created_at);
  const targetInfo = normalizeTargetLink(order.target_link);
  const target = targetInfo.canonicalUrl;
  const store = normalizeName(order.store_name);
  const buyer = normalizeName(order.buyer_name);
  const currentNo = cleanWorkerValue(order.work_order).toUpperCase();
  const hintNo = cleanWorkerValue(options?.hintNoOrder).toUpperCase();

  const matchingDetails = tab.rows.filter(({ cells }) =>
    date && parseFlexibleWibDate(cells[cols.dateIdx]).wibDate === date &&
    normalizeName(cells[cols.storeIdx]) === store && normalizeName(cells[cols.buyerIdx]) === buyer &&
    readSheetQuantity(cells[cols.qtyIdx]) === Number(order.quantity)
  );
  const candidates = matchingDetails.filter(({ cells }) =>
    normalizeTargetLink(cells[cols.linkIdx] || '').canonicalUrl === target);
  const identified = candidates.filter(({ cells }) =>
    currentNo && cleanWorkerValue(cells[cols.noOrderIdx]).toUpperCase() === currentNo
  );
  const sameDetails = orders.filter(other => other.created_by !== '__DELETED__' &&
    other.order_type === order.order_type && toWibDateString(other.created_at) === date &&
    normalizeName(other.store_name) === store && normalizeName(other.buyer_name) === buyer &&
    Number(other.quantity) === Number(order.quantity));
  const similarOrders = sameDetails.filter(other => other.id !== order.id &&
    normalizeTargetLink(other.target_link).canonicalUrl === target);
  if (target && identified.length === 1 &&
      !similarOrders.some(other => cleanWorkerValue(other.work_order).toUpperCase() === currentNo)) {
    return { ...identified[0], cols };
  }
  if (target && candidates.length === 1 && similarOrders.length === 0) {
    const sheetNumber = cleanWorkerValue(candidates[0].cells[cols.noOrderIdx]).toUpperCase();
    if (!currentNo || !sheetNumber || currentNo === sheetNumber) return { ...candidates[0], cols };
  }
  if (store && buyer && Number(order.quantity) > 0) {
    const exactNumber = matchingDetails.filter(({ cells }) =>
      currentNo && cleanWorkerValue(cells[cols.noOrderIdx]).toUpperCase() === currentNo);
    const possible = exactNumber.length ? exactNumber : matchingDetails;
    if (possible.length === 1 && !normalizeTargetLink(possible[0].cells[cols.linkIdx] || '').canonicalUrl) {
      const row = possible[0];
      const sheetNumber = cleanWorkerValue(row.cells[cols.noOrderIdx]);
      if ((!currentNo || !sheetNumber || sheetNumber.toUpperCase() === currentNo) &&
          pickBlankTargetAssignmentOrder(sameDetails, sheetNumber)?.id === order.id) {
        return { ...row, cols };
      }
    }
  }
  if (matchingDetails.length > 0) {
    throw new WorkerSheetConflict('Ada pesanan serupa atau target berbeda. Baris spreadsheet belum bisa dipastikan.');
  }

  // Tier B fallback: supports H±1 WIB midnight shifts, buyer parenthetical suffixes like "(3)",
  // and unique exact-target+store+qty matches when exact same-day details found zero rows.
  const withinWindow = (rowWibDate: string | null) => {
    const diff = diffCalendarDays(rowWibDate, date);
    return diff !== null && Math.abs(diff) <= 1;
  };
  const compatibleDetails = tab.rows.filter(({ cells }) =>
    date && store && Number(order.quantity) > 0 &&
    withinWindow(parseFlexibleWibDate(cells[cols.dateIdx]).wibDate) &&
    normalizeName(cells[cols.storeIdx]) === store &&
    isBuyerCompatible(cells[cols.buyerIdx], order.buyer_name) !== 'NONE' &&
    readSheetQuantity(cells[cols.qtyIdx]) === Number(order.quantity)
  );
  const relaxedSameDetails = orders.filter(other => other.created_by !== '__DELETED__' &&
    withinWindow(toWibDateString(other.created_at)) &&
    normalizeName(other.store_name) === store &&
    isBuyerCompatible(other.buyer_name, order.buyer_name) !== 'NONE' &&
    Number(other.quantity) === Number(order.quantity));

  if (compatibleDetails.length > 0) {
    const relaxedCandidates = compatibleDetails.filter(({ cells }) =>
      target && compareLinks(normalizeTargetLink(cells[cols.linkIdx] || ''), targetInfo) === 'EXACT'
    );
    const conflictingOrdersForRow = (rowBuyer: string) => orders.filter(other =>
      other.id !== order.id && other.created_by !== '__DELETED__' &&
      withinWindow(toWibDateString(other.created_at)) &&
      normalizeName(other.store_name) === store &&
      Number(other.quantity) === Number(order.quantity) &&
      (isBuyerCompatible(other.buyer_name, order.buyer_name) !== 'NONE' ||
       isBuyerCompatible(other.buyer_name, rowBuyer) !== 'NONE') &&
      compareLinks(normalizeTargetLink(other.target_link), targetInfo) === 'EXACT'
    );
    const relaxedIdentified = relaxedCandidates.filter(({ cells }) =>
      currentNo && cleanWorkerValue(cells[cols.noOrderIdx]).toUpperCase() === currentNo
    );
    if (target && relaxedIdentified.length === 1 &&
        !conflictingOrdersForRow(relaxedIdentified[0].cells[cols.buyerIdx]).some(
          other => cleanWorkerValue(other.work_order).toUpperCase() === currentNo
        )) {
      return { ...relaxedIdentified[0], cols };
    }
    if (target && relaxedCandidates.length === 1 &&
        conflictingOrdersForRow(relaxedCandidates[0].cells[cols.buyerIdx]).length === 0) {
      const sheetNumber = cleanWorkerValue(relaxedCandidates[0].cells[cols.noOrderIdx]).toUpperCase();
      if (!currentNo || !sheetNumber || currentNo === sheetNumber) return { ...relaxedCandidates[0], cols };
    }
    if (target && relaxedCandidates.length > 1 && hintNo &&
        !orders.some(other => other.id !== order.id && other.created_by !== '__DELETED__' &&
          cleanWorkerValue(other.work_order).toUpperCase() === hintNo)) {
      const hinted = relaxedCandidates.filter(({ cells }) =>
        cleanWorkerValue(cells[cols.noOrderIdx]).toUpperCase() === hintNo
      );
      if (hinted.length === 1 && conflictingOrdersForRow(hinted[0].cells[cols.buyerIdx]).length === 0) {
        return { ...hinted[0], cols };
      }
    }
    if (store && buyer && Number(order.quantity) > 0) {
      const exactNumber = compatibleDetails.filter(({ cells }) =>
        currentNo && cleanWorkerValue(cells[cols.noOrderIdx]).toUpperCase() === currentNo);
      const possible = exactNumber.length ? exactNumber : compatibleDetails;
      if (possible.length === 1 && !normalizeTargetLink(possible[0].cells[cols.linkIdx] || '').canonicalUrl) {
        const row = possible[0];
        const sheetNumber = cleanWorkerValue(row.cells[cols.noOrderIdx]);
        if ((!currentNo || !sheetNumber || sheetNumber.toUpperCase() === currentNo) &&
            pickBlankTargetAssignmentOrder(relaxedSameDetails, sheetNumber)?.id === order.id) {
          return { ...row, cols };
        }
      }
    }
    throw new WorkerSheetConflict('Ada pesanan serupa atau target berbeda. Baris spreadsheet belum bisa dipastikan.');
  }

  if (target && store && Number(order.quantity) > 0) {
    const targetMatches = tab.rows.filter(({ cells }) =>
      withinWindow(parseFlexibleWibDate(cells[cols.dateIdx]).wibDate) &&
      normalizeName(cells[cols.storeIdx]) === store &&
      readSheetQuantity(cells[cols.qtyIdx]) === Number(order.quantity) &&
      compareLinks(normalizeTargetLink(cells[cols.linkIdx] || ''), targetInfo) === 'EXACT'
    );
    const sameTargetOrders = orders.filter(other => other.id !== order.id && other.created_by !== '__DELETED__' &&
      withinWindow(toWibDateString(other.created_at)) &&
      normalizeName(other.store_name) === store &&
      Number(other.quantity) === Number(order.quantity) &&
      compareLinks(normalizeTargetLink(other.target_link), targetInfo) === 'EXACT');
    if (targetMatches.length === 1 && sameTargetOrders.length === 0) {
      const sheetNumber = cleanWorkerValue(targetMatches[0].cells[cols.noOrderIdx]).toUpperCase();
      if (!currentNo || !sheetNumber || currentNo === sheetNumber) return { ...targetMatches[0], cols };
    }
    if (targetMatches.length > 0) {
      throw new WorkerSheetConflict('Ada pesanan serupa atau target berbeda. Baris spreadsheet belum bisa dipastikan.');
    }
  }

  if (currentNo && store && Number(order.quantity) > 0 &&
      !orders.some(other => other.id !== order.id && other.created_by !== '__DELETED__' &&
        cleanWorkerValue(other.work_order).toUpperCase() === currentNo)) {
    const byNo = tab.rows.filter(({ cells }) =>
      withinWindow(parseFlexibleWibDate(cells[cols.dateIdx]).wibDate) &&
      normalizeName(cells[cols.storeIdx]) === store &&
      readSheetQuantity(cells[cols.qtyIdx]) === Number(order.quantity) &&
      cleanWorkerValue(cells[cols.noOrderIdx]).toUpperCase() === currentNo
    );
    if (byNo.length === 1) {
      const rowLink = normalizeTargetLink(byNo[0].cells[cols.linkIdx] || '');
      if (target && rowLink.canonicalUrl && compareLinks(rowLink, targetInfo) === 'NONE') {
        throw new WorkerSheetConflict('Ada pesanan serupa atau target berbeda. Baris spreadsheet belum bisa dipastikan.');
      }
      return { ...byNo[0], cols };
    }
  }

  throw new WorkerSheetConflict('Baris pesanan belum ditemukan di spreadsheet.');
}

type AssignmentSnapshot = Map<string, { identity: string; worker: string; number: string }>;
const baselineFile = 'worker/sheet-assignments-v1.json';
const digest = (value: string) => value ? createHash('sha256').update(value).digest('hex') : '';

function baselineStorage() {
  const { url, secretKey } = getServerSupabaseConfig();
  if (!secretKey) throw new Error('Penyimpanan sinkronisasi worker belum dikonfigurasi.');
  return createClient(url, secretKey, { auth: { persistSession: false } }).storage.from('gm-agency-sync');
}

export async function loadAssignmentSnapshot(): Promise<AssignmentSnapshot> {
  const { data, error } = await baselineStorage().download(baselineFile);
  if (error) {
    if (/not found|does not exist/i.test(error.message) && !/bucket/i.test(error.message)) return new Map();
    throw new Error('Snapshot sinkronisasi worker gagal dibaca: ' + error.message);
  }
  return new Map(JSON.parse(await data.text()));
}

export async function saveAssignmentSnapshot(snapshot: AssignmentSnapshot) {
  const { error } = await baselineStorage().upload(baselineFile, Buffer.from(JSON.stringify([...snapshot])), {
    upsert: true, contentType: 'application/json', cacheControl: '0',
  });
  if (error) throw new Error('Snapshot sinkronisasi worker gagal disimpan: ' + error.message);
}

export function snapshotAssignments(tabs: ParsedSheetTabResult[]): AssignmentSnapshot {
  const snapshot: AssignmentSnapshot = new Map();
  for (const tab of tabs) {
    const cols = detectColumns(tab.headers);
    const identityColumns = [cols.dateIdx, cols.storeIdx, cols.buyerIdx, cols.linkIdx, cols.qtyIdx];
    for (const { rowNumber, cells } of tab.rows) {
      snapshot.set(tab.tabName + ':' + rowNumber, {
        identity: digest(JSON.stringify(identityColumns.map(index => cells[index] || ''))),
        worker: digest(cleanWorkerValue(cells[cols.workerIdx])),
        number: digest(cleanWorkerValue(cells[cols.noOrderIdx])),
      });
    }
  }
  return snapshot;
}

export function changedAssignments(previous: AssignmentSnapshot, next: AssignmentSnapshot) {
  const changes = new Map<string, { worker: boolean; number: boolean }>();
  for (const [key, current] of next) {
    const before = previous.get(key);
    if (before?.identity === current.identity || (!before && previous.size > 0)) {
      const worker = Boolean(current.worker && current.worker !== before?.worker);
      const number = Boolean(current.number && current.number !== before?.number);
      if (worker || number) changes.set(key, { worker, number });
    }
  }
  return changes;
}

export async function writePrivateAssignment(
  order: ExistingOrderRecord, orders: ExistingOrderRecord[], field: AssignmentField, value: string,
  baseline?: AssignmentSnapshot,
) {
  const primaryTabName = sourceTab(order.order_type);
  const [primaryTab] = await readPrivateWorkerSheets(order.order_type);
  let matchedTab = primaryTab;
  let source = sources().find(({ tabName }) => tabName === primaryTabName);
  if (!matchedTab || !source) throw new Error('Spreadsheet bot belum dikonfigurasi.');

  const hintNoOrder = field === 'work_order' ? cleanWorkerValue(value).toUpperCase() : undefined;
  let located: ReturnType<typeof findAssignmentRow> | undefined;
  try {
    located = findAssignmentRow(matchedTab, order, orders, { hintNoOrder });
  } catch (err) {
    const canFallbackCrossTab =
      err instanceof WorkerSheetConflict &&
      err.message === 'Baris pesanan belum ditemukan di spreadsheet.' &&
      sources().length > 1;
    if (!canFallbackCrossTab) throw err;

    const allTabs = await readPrivateWorkerSheets();
    for (const candidateTab of allTabs) {
      if (candidateTab.tabName === primaryTabName) continue;
      try {
        located = findAssignmentRow(candidateTab, order, orders, { hintNoOrder });
        matchedTab = candidateTab;
        source = sources().find(({ tabName }) => tabName === candidateTab.tabName);
        break;
      } catch (otherErr) {
        if (otherErr instanceof WorkerSheetConflict && otherErr.message !== 'Baris pesanan belum ditemukan di spreadsheet.') {
          throw otherErr;
        }
      }
    }
    if (!located || !source) throw err;
  }

  const { rowNumber, cells, cols } = located;
  const index = field === 'worker_id' ? cols.workerIdx : cols.noOrderIdx;
  const oldValue = cleanWorkerValue(cells[index]);
  const lastWorker = cleanWorkerValue(order.worker_id);
  const recorded = baseline?.get(matchedTab.tabName + ':' + rowNumber);
  const latest = snapshotAssignments([{ ...matchedTab, rows: [{ rowNumber, cells }] }]).get(matchedTab.tabName + ':' + rowNumber);
  const knownHistoricalWorker = lastWorker && recorded?.identity === latest?.identity && recorded?.worker === digest(oldValue);
  if (oldValue === value) return;
  if (oldValue && (field === 'work_order' || (oldValue.toLowerCase() !== lastWorker.toLowerCase() && !knownHistoricalWorker))) {
    throw new WorkerSheetConflict(field === 'work_order'
      ? 'No Order sudah terisi di spreadsheet. Muat ulang untuk melihat nomor tersebut.'
      : 'Worker baru tercatat di spreadsheet. Muat ulang sebelum menggantinya.');
  }
  const token = await getToken(true);
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${source.id}/values/`;
  const rowRange = encodeURIComponent(`'KELOLADATA'!A${rowNumber}:Z${rowNumber}`);
  const check = await fetch(base + rowRange, { headers, signal: AbortSignal.timeout(12000) });
  if (!check.ok) throw new Error('Baris spreadsheet gagal dibaca ulang.');
  const live = (await check.json()).values?.[0]?.map(String) || [];
  const trackedColumns = [cols.dateIdx, cols.storeIdx, cols.buyerIdx, cols.linkIdx, cols.qtyIdx, cols.workerIdx, cols.noOrderIdx]
    .filter(column => column >= 0);
  if (trackedColumns.some(column => (live[column] || '') !== (cells[column] || ''))) {
    throw new WorkerSheetConflict('Baris spreadsheet baru berubah. Muat ulang sebelum menyimpan.');
  }
  const range = encodeURIComponent(`'KELOLADATA'!${colLetter(index)}${rowNumber}`);
  const response = await fetch(base + range + '?valueInputOption=RAW&includeValuesInResponse=true', {
    method: 'PUT', headers, body: JSON.stringify({ values: [[value]] }), signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`Spreadsheet menolak penyimpanan (HTTP ${response.status}).`);
  if ((await response.json()).updatedData?.values?.[0]?.[0] !== value) {
    throw new Error('Spreadsheet belum mengonfirmasi perubahan.');
  }
}

