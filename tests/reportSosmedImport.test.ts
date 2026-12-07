import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { changedAssignments, findAssignmentRow, snapshotAssignments, writePrivateAssignment } from '../server/privateWorkerSheets';
import {
  generateImportPreview,
  executeConfirmImport,
  syncWorkersFromBotSheets,
  matchWebhookShopeeOrder,
  detectColumns,
  ImportStorageAdapter,
  ExistingOrderRecord,
  ParsedSheetTabResult,
  normalizeTargetLink,
  parseFlexibleWibDate,
  toWibDateString,
  cleanWorkerValue,
} from '../server/reportSosmedImport';

class MockImportStorage implements ImportStorageAdapter {
  public orders: ExistingOrderRecord[] = [];
  public payStatuses: Record<string, { paymentStatus: string; rawPaymentStatus: string; sourceRef: string }> = {};
  public secretKeyAvailable = true;
  public failPaymentWriteForOrderIds = new Set<string>();
  public failAllPaymentWrites = false;
  public paymentWriteCalls = 0;

  constructor(initialOrders: ExistingOrderRecord[] = [], initialPay: Record<string, string> = {}) {
    this.orders = initialOrders.map((o) => ({ ...o }));
    for (const [k, v] of Object.entries(initialPay)) {
      this.payStatuses[k] = { paymentStatus: v, rawPaymentStatus: v, sourceRef: 'seed' };
    }
  }

  hasSecretKey(): boolean {
    return this.secretKeyAvailable;
  }

  async fetchExistingOrders(): Promise<ExistingOrderRecord[]> {
    return this.orders.map((o) => ({ ...o }));
  }

  async fetchPaymentStatuses(orderIds: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const id of orderIds) {
      if (this.payStatuses[id]) {
        out[id] = this.payStatuses[id].paymentStatus;
      }
    }
    return out;
  }

  async insertShopeeOrder(order: Record<string, any>): Promise<{ error: string | null; duplicate?: boolean }> {
    if (this.orders.some((o) => o.id === order.id)) {
      return { error: `duplicate key value violates unique constraint "${order.id}"`, duplicate: true };
    }
    this.orders.push(order as ExistingOrderRecord);
    return { error: null };
  }

  async deleteShopeeOrder(id: string): Promise<{ error: string | null }> {
    this.orders = this.orders.filter((o) => o.id !== id);
    return { error: null };
  }

  async writePaymentStatus(payload: {
    orderId: string;
    paymentStatus: string;
    rawPaymentStatus: string;
    sourceRef: string;
    sheetOrderNo: string;
    updatedBy: string;
  }): Promise<{ error: string | null }> {
    this.paymentWriteCalls++;
    if (this.failAllPaymentWrites || this.failPaymentWriteForOrderIds.has(payload.orderId)) {
      return { error: 'permission denied for table gm_pay_order_status' };
    }
    this.payStatuses[payload.orderId] = {
      paymentStatus: payload.paymentStatus,
      rawPaymentStatus: payload.rawPaymentStatus,
      sourceRef: payload.sourceRef,
    };
    return { error: null };
  }

  async updateShopeeOrderWorker(
    id: string,
    updates: { worker_id?: string; work_order?: string }
  ): Promise<{ error: string | null }> {
    const idx = this.orders.findIndex((o) => o.id === id);
    if (idx === -1) return { error: `Order ${id} tidak ditemukan` };
    this.orders[idx] = {
      ...this.orders[idx],
      ...(updates.worker_id !== undefined ? { worker_id: updates.worker_id } : {}),
      ...(updates.work_order !== undefined ? { work_order: updates.work_order } : {}),
    };
    return { error: null };
  }
}

const assignmentOrder: ExistingOrderRecord = {
  id: 'shp-assignment', order_type: 'REPORT_ALL_SOSMED', store_name: 'Toko', buyer_name: 'Klien',
  service_type: 'Report Instagram', quantity: 100, target_link: 'https://www.instagram.com/p/example/',
  work_order: '', worker_id: '', formatted_text: '', created_at: '2026-11-28T12:00:00+07:00',
};

function assignmentSheet(number = '', worker = ''): ParsedSheetTabResult {
  return {
    tabName: 'REPORT ALL SOSMED',
    headers: ['Tanggal', 'No Order', 'Nama Toko', 'Nama Klien', 'Link Target', 'SPAM', 'Order', 'Worker'],
    rows: [{ rowNumber: 2, cells: ['28/11/2026', number, 'Toko', 'Klien', assignmentOrder.target_link, '', '100', worker] }],
  };
}

test('private assignment sync reads historical changes and refuses repeat-order ambiguity', async () => {
  const original = assignmentSheet('', 'Ani');
  const revised = assignmentSheet('', 'Budi');
  const changes = changedAssignments(snapshotAssignments([original]), snapshotAssignments([revised]));
  assert.deepEqual([...changes], [['REPORT ALL SOSMED:2', { worker: true, number: false }]]);
  const storage = new MockImportStorage([{ ...assignmentOrder, worker_id: 'Ani' }]);
  await syncWorkersFromBotSheets(storage, {
    prebuiltTabs: [revised], strictSheetRows: true, reflectSheetWorkers: true,
    changedAssignmentRows: changes, autoCreateMissing: false,
  });
  assert.equal(storage.orders[0].worker_id, 'Budi');
  assert.equal(changedAssignments(snapshotAssignments([revised]), snapshotAssignments([assignmentSheet()])).size, 0);
  assert.throws(() => findAssignmentRow(original, assignmentOrder, [
    assignmentOrder, { ...assignmentOrder, id: 'shp-repeat' },
  ]), /pesanan serupa/);
});

test('blank sheet targets can match a unique order without mixing manual and bot rows', async () => {
  const original = { ...assignmentOrder, work_order: 'WA968' };
  const shadow = { ...original, id: 'shp-bot-wa-wa968', target_link: '' };
  const tab = assignmentSheet('WA968', 'Budi');
  tab.rows[0].cells[4] = '-';
  assert.equal(findAssignmentRow(tab, original, [original, shadow]).rowNumber, 2);
  assert.equal(findAssignmentRow(tab, assignmentOrder, [assignmentOrder, shadow]).rowNumber, 2);
  assert.throws(() => findAssignmentRow(tab, shadow, [original, shadow]), /belum bisa dipastikan/);

  const blankNumber = assignmentSheet();
  blankNumber.rows[0].cells[4] = '';
  assert.equal(findAssignmentRow(blankNumber, assignmentOrder, [assignmentOrder]).rowNumber, 2);
  assert.throws(() => findAssignmentRow(blankNumber, assignmentOrder, [
    assignmentOrder, { ...assignmentOrder, id: 'shp-repeat', target_link: '' },
  ]), /belum bisa dipastikan/);

  const unrelated = assignmentSheet('WA968');
  unrelated.rows[0].cells[4] = 'https://example.test/another-target';
  assert.throws(() => findAssignmentRow(unrelated, original, [original]), /target berbeda/);

  const storage = new MockImportStorage([original, shadow]);
  await syncWorkersFromBotSheets(storage, {
    prebuiltTabs: [tab], strictSheetRows: true, reflectSheetWorkers: true, autoCreateMissing: false,
  });
  assert.equal(storage.orders.find(order => order.id === original.id)?.worker_id, 'Budi');
  assert.equal(storage.orders.find(order => order.id === shadow.id)?.worker_id, '');
});

test('manual assignment writes just the confirmed Worker or No Order cell', async (t) => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' }, publicKeyEncoding: { format: 'pem', type: 'spki' },
  });
  const oldKey = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  const oldSheet = process.env.WORKER_BOT_SOSMED_SHEET_ID;
  process.env.GOOGLE_SERVICE_ACCOUNT_KEY = JSON.stringify({ client_email: 'test@example.test', private_key: privateKey });
  process.env.WORKER_BOT_SOSMED_SHEET_ID = 'test_sheet';
  t.after(() => {
    if (oldKey === undefined) delete process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
    else process.env.GOOGLE_SERVICE_ACCOUNT_KEY = oldKey;
    if (oldSheet === undefined) delete process.env.WORKER_BOT_SOSMED_SHEET_ID;
    else process.env.WORKER_BOT_SOSMED_SHEET_ID = oldSheet;
  });
  const tab = assignmentSheet();
  const cells = tab.rows[0].cells;
  const writes: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'mock', expires_in: 3600 });
    const range = decodeURIComponent(url.pathname.split('/values/')[1]);
    if (init?.method === 'PUT') {
      const [[value]] = JSON.parse(String(init.body)).values;
      writes.push(range);
      cells[range.endsWith('H2') ? 7 : 1] = value;
      return Response.json({ updatedData: { values: [[value]] } });
    }
    return Response.json({ values: range.endsWith('A1:Z') ? [tab.headers, cells] : [cells] });
  });
  await writePrivateAssignment(assignmentOrder, [assignmentOrder], 'worker_id', 'Bunga');
  await writePrivateAssignment(assignmentOrder, [assignmentOrder], 'work_order', 'MDK601');
  assert.deepEqual(writes, ["'KELOLADATA'!H2", "'KELOLADATA'!B2"]);
  await assert.rejects(writePrivateAssignment(assignmentOrder, [assignmentOrder], 'work_order', 'OTHER'), /sudah terisi/);
  assert.equal(writes.length, 2);
});

test('private sheet sync keeps repeat orders separate and can run twice', async () => {
  const target = 'https://www.instagram.com/p/example/';
  const storage = new MockImportStorage([{
    id: 'shp-original', order_type: 'REPORT_ALL_SOSMED', store_name: 'Toko', buyer_name: 'Klien',
    service_type: 'Report Instagram', quantity: 100, target_link: target, work_order: '', worker_id: '',
    created_at: '2026-12-01T12:00:00+07:00',
  } as ExistingOrderRecord]);
  const params = {
    strictSheetRows: true, minWibDate: '2026-12-01',
    sosmedCsvText: [
      'Tanggal,No Order,Nama Toko,Nama Klien,LINK Target,SPAM,Order,Worker',
      `01/12/2026,NA100,Toko,Klien,${target},Report Instagram,100,Ani`,
      `01/12/2026,NA200,Toko,Klien,${target},Report Instagram,200,Ani`,
      `01/12/2026,NA200,Toko,Klien,${target},Report Instagram,200,Ani`,
      `02/12/2026,NA200,Toko,Klien,${target},Report Instagram,200,Ani`,
    ].join('\n'),
  };
  const first = await syncWorkersFromBotSheets(storage, params);
  assert.equal(first.updatedWorkOrdersCount, 1);
  assert.equal(first.createdOrdersCount, 3);
  assert.equal(storage.orders.find(o => o.id === 'shp-original')?.work_order, 'NA100');
  assert.equal(storage.orders.filter(o => o.work_order === 'NA200' && o.quantity === 200).length, 3);
  const second = await syncWorkersFromBotSheets(storage, params);
  assert.equal(second.createdOrdersCount, 0);
  assert.equal(second.updatedWorkOrdersCount, 0);
  assert.equal(storage.orders.length, 4);
});

test('WIB date parsing & URL normalization handle Indonesian formats and tracking params', () => {
  assert.equal(parseFlexibleWibDate('29/11/2026').wibDate, '2026-11-29');
  assert.equal(parseFlexibleWibDate('29 Nov 2026').wibDate, '2026-11-29');
  assert.equal(parseFlexibleWibDate('29 Nopember 2026').wibDate, '2026-11-29');
  assert.equal(parseFlexibleWibDate('Date(2026,10,29)').wibDate, '2026-11-29');
  // 2026-11-28T17:30:00Z is 2026-11-29 00:30 WIB
  assert.equal(toWibDateString('2026-11-28T17:30:00.000Z'), '2026-11-29');

  const fbA = normalizeTargetLink('https://web.facebook.com/tokobaju/posts/123456/?evlk=abc&mibextid=xyz');
  const fbB = normalizeTargetLink('https://www.facebook.com/tokobaju/posts/123456/');
  assert.equal(fbA.canonicalUrl, fbB.canonicalUrl);

  const ttA = normalizeTargetLink('https://www.tiktok.com/@brand.id/video/7441122334455?_r=1&_t=ZS-999');
  const ttB = normalizeTargetLink('https://tiktok.com/@brand.id/video/7441122334455');
  assert.equal(ttA.canonicalUrl, ttB.canonicalUrl);
});

test('29 Nov 2026 WIB verification audit: 23 KELOLADATA Sosmed vs 12 prod orders (8 exact, 8 doubtful, 2 historical Nov 7, 5 rows 3887/3890/3898/3900/3901)', async () => {
  const existingOrders: ExistingOrderRecord[] = [
    // 8 exact pairs on 2026-11-29 WIB (including one stored as 2026-11-28T18:00Z = 01:00 WIB Nov 29)
    ...Array.from({ length: 8 }, (_, idx) => ({
      id: `shp-exact-${idx + 1}`,
      order_type: 'REPORT_ALL_SOSMED' as const,
      store_name: `Toko Exact ${idx + 1}`,
      buyer_name: `Klien ${idx + 1}`,
      service_type: 'Vote IG',
      quantity: (idx + 1) * 100,
      target_link: `https://www.instagram.com/p/EXACT${idx + 1}/`,
      formatted_text: '',
      work_order: `PROD-EX-${idx + 1}`,
      status: 'DONE' as const,
      created_at: idx === 0 ? '2026-11-28T18:10:00.000Z' : '2026-11-29T04:00:00.000Z',
    })),
    // 4 remaining prod Sosmed orders on 2026-11-29 WIB (12 total on Nov 29!) that produce doubtful matches (e.g. qty diff / partial link diff)
    ...Array.from({ length: 4 }, (_, idx) => ({
      id: `shp-doubt-29-${idx + 1}`,
      order_type: 'REPORT_ALL_SOSMED' as const,
      store_name: `Toko Ragu ${idx + 1}`,
      buyer_name: `Klien Ragu ${idx + 1}`,
      service_type: 'Report TikTok',
      quantity: 250,
      target_link: `https://www.tiktok.com/@ragu${idx + 1}/video/9900${idx + 1}`,
      formatted_text: '',
      work_order: `PROD-RG29-${idx + 1}`,
      status: 'DONE' as const,
      created_at: '2026-11-29T09:00:00.000Z',
    })),
    // Adjacent H±1 WIB orders (Nov 28 & Nov 30) causing remaining 4 doubtful candidates
    {
      id: 'shp-doubt-28-1',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'Toko HMin1',
      buyer_name: 'Klien 5',
      service_type: 'Report FB',
      quantity: 300,
      target_link: 'https://facebook.com/hmin1/posts/501',
      formatted_text: '',
      created_at: '2026-11-28T12:00:00+07:00',
    },
    {
      id: 'shp-doubt-28-2',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'Toko HMin1 B',
      buyer_name: 'Klien 6',
      service_type: 'Report IG',
      quantity: 400,
      target_link: 'https://instagram.com/p/HMIN2',
      formatted_text: '',
      created_at: '2026-11-28T15:00:00+07:00',
    },
    {
      id: 'shp-doubt-30-1',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'Toko HPlus1 A',
      buyer_name: 'Klien 7',
      service_type: 'Report YT',
      quantity: 500,
      target_link: 'https://youtube.com/watch?v=HPLUS3',
      formatted_text: '',
      created_at: '2026-11-30T10:00:00+07:00',
    },
    {
      id: 'shp-doubt-30-2',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'Toko HPlus1 B',
      buyer_name: 'Klien 8',
      service_type: 'Report X',
      quantity: 600,
      target_link: 'https://x.com/user8/status/8008',
      formatted_text: '',
      created_at: '2026-11-30T11:00:00+07:00',
    },
    // 2 Historical orders on 7 November 2026 WIB
    {
      id: 'shp-nov7-1',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'Toko Hist 1',
      buyer_name: 'Klien Hist 1',
      service_type: 'Report IG',
      quantity: 100,
      target_link: 'https://instagram.com/p/NOV7ITEM1',
      formatted_text: '',
      created_at: '2026-11-07T10:00:00+07:00',
    },
    {
      id: 'shp-nov7-2',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'Toko Hist 2',
      buyer_name: 'Klien Hist 2',
      service_type: 'Report TikTok',
      quantity: 150,
      target_link: 'https://www.tiktok.com/@hist2/video/7772',
      formatted_text: '',
      created_at: '2026-11-07T14:00:00+07:00',
    },
  ];

  const storage = new MockImportStorage(existingOrders, {
    'shp-exact-1': 'PAID',
  });

  const headers = ['Baris', 'Tanggal', 'No Order', 'Nama Toko', 'Nama Klien', 'LINK Target', 'SPAM', 'Order', 'Worker', 'Admin', 'Status Bayar', 'Status Kerja'];
  const rows: Array<{ rowNumber: number; cells: string[] }> = [
    // 8 exact pairs
    ...Array.from({ length: 8 }, (_, idx) => ({
      rowNumber: 3860 + idx,
      cells: [
        String(3860 + idx),
        '29/11/2026',
        `KD-EX-${idx + 1}`,
        `Toko Exact ${idx + 1}`,
        `Klien ${idx + 1}`,
        `https://instagram.com/p/EXACT${idx + 1}?igshid=tracking123`,
        'Vote IG',
        String((idx + 1) * 100),
        'Worker1',
        'Era',
        'LUNAS',
        'DONE',
      ],
    })),
    // 4 doubtful (same date Nov 29 WIB, qty mismatch)
    ...Array.from({ length: 4 }, (_, idx) => ({
      rowNumber: 3870 + idx,
      cells: [
        String(3870 + idx),
        '29 Nov 2026',
        `KD-RG-${idx + 1}`,
        `Toko Ragu ${idx + 1}`,
        `Klien Ragu ${idx + 1}`,
        `https://tiktok.com/@ragu${idx + 1}/video/9900${idx + 1}?_r=1&_t=99`,
        'Report TikTok',
        '999', // differs from 250 in Supabase -> doubtful!
        'Worker2',
        'Cika',
        'PAID',
        'DONE',
      ],
    })),
    // 4 doubtful (Nov 28 & Nov 30 ±1 day WIB)
    {
      rowNumber: 3874,
      cells: ['3874', '29/11/2026', 'KD-H-1', 'Toko HMin1', 'Klien 5', 'https://web.facebook.com/hmin1/posts/501?gwpx=1', 'Report FB', '300', 'W1', 'Vira', 'PAID', 'DONE'],
    },
    {
      rowNumber: 3875,
      cells: ['3875', '29/11/2026', 'KD-H-2', 'Toko HMin1 B', 'Klien 6', 'https://instagram.com/p/HMIN2/', 'Report IG', '400', 'W1', 'Vira', 'UNPAID', 'DONE'],
    },
    {
      rowNumber: 3876,
      cells: ['3876', '29/11/2026', 'KD-H-3', 'Toko HPlus1 A', 'Klien 7', 'https://youtu.be/HPLUS3', 'Report YT', '500', 'W2', 'Arok', 'PAID', 'DONE'],
    },
    {
      rowNumber: 3877,
      cells: ['3877', '29/11/2026', 'KD-H-4', 'Toko HPlus1 B', 'Klien 8', 'https://twitter.com/user8/status/8008?s=20', 'Report X', '600', 'W2', 'Arok', 'PENDING', 'DONE'],
    },
    // 2 historical candidates matching Nov 7
    {
      rowNumber: 3880,
      cells: ['3880', '29/11/2026', 'KD-NOV7-1', 'Toko Hist 1', 'Klien Hist 1', 'https://instagram.com/p/NOV7ITEM1', 'Report IG', '100', 'W1', 'Era', 'LUNAS', 'DONE'],
    },
    {
      rowNumber: 3881,
      cells: ['3881', '29/11/2026', 'KD-NOV7-2', 'Toko Hist 2', 'Klien Hist 2', 'https://tiktok.com/@hist2/video/7772', 'Report TikTok', '150', 'W1', 'Era', 'BELUM BAYAR', 'DONE'],
    },
    // 5 remaining rows: 3887, 3890, 3898, 3900, 3901 (including ambiguous/missing order_no to verify NEEDS_CHECK handling!)
    {
      rowNumber: 3887,
      cells: ['3887', '29/11/2026', '', 'Toko Lima 1', 'Klien Lima 1', 'https://instagram.com/p/BARIS3887', 'Report IG', '100', 'W1', 'Era', 'LUNAS', 'DONE'],
    },
    {
      rowNumber: 3890,
      cells: ['3890', '29/11/2026', 'KD-3890/3891', 'Toko Lima 2', 'Klien Lima 2', 'https://instagram.com/p/BARIS3890', 'Report IG', '200', 'W1', 'Era', 'BELUM BAYAR', 'DONE'],
    },
    {
      rowNumber: 3898,
      cells: ['3898', '29/11/2026', 'KD-3898', 'Toko Lima 3', 'Klien Lima 3', 'https://instagram.com/p/BARIS3898', 'Report IG', '120', 'W2', 'Cika', 'LUNAS', 'DONE'],
    },
    {
      rowNumber: 3900,
      cells: ['3900', '29/11/2026', 'KD-3900', 'Toko Lima 4', 'Klien Lima 4', 'https://tiktok.com/@lima4/video/3900', 'Report TikTok', '250', 'W2', 'Vira', 'BELUM BAYAR', 'DONE'],
    },
    {
      rowNumber: 3901,
      cells: ['3901', '29/11/2026', 'KD-3901', 'Toko Lima 5', 'Klien Lima 5', 'https://facebook.com/lima5/posts/3901', 'Report FB', '300', 'W3', 'Arok', 'PENDING', 'DONE'],
    },
    // Non-Sosmed row inside KELOLADATA on Nov 29 that should be excluded by REPORT_ALL_SOSMED filter
    {
      rowNumber: 3902,
      cells: ['3902', '29/11/2026', 'KD-MAPS-1', 'Klinik Gigi', 'Pasien', 'https://maps.google.com/?cid=12345', 'G_MAPS', '10', 'W4', 'Era', 'LUNAS', 'DONE'],
    },
  ];

  const prebuiltTabs: ParsedSheetTabResult[] = [{ tabName: 'KELOLADATA', headers, rows }];

  const preview = await generateImportPreview(storage, {
    sourceType: 'sheet_url',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/1TestKelolaDataSheetId12345/edit',
    tabName: 'KELOLADATA',
    orderTypeFilter: 'REPORT_ALL_SOSMED',
    targetWibDate: '2026-11-29',
    prebuiltTabs,
  });

  assert.equal(preview.summary.sosmedRowsCount, 23);
  assert.equal(preview.summary.existingSosmedOnTargetDate, 12);
  assert.equal(preview.summary.matchedCount, 8);
  assert.equal(preview.summary.doubtfulCount, 8);
  assert.equal(preview.summary.historicalCount, 2);
  // Rows 3887 (missing order_no) + 3890 (ambiguous order_no) -> NEEDS_CHECK (2)
  // Rows 3898, 3900, 3901 -> UNMATCHED_NEW (3), all with defaultSelected === false
  assert.equal(preview.summary.needsCheckCount, 2);
  assert.equal(preview.summary.unmatchedNewCount, 3);
  assert.equal(preview.rows.every((r) => r.defaultSelected === false), true);

  // Confirm historical Nov 7 candidate IDs are surfaced on rows 3880 & 3881
  const nov7Row = preview.rows.find((r) => r.sheetOrderNo === 'KD-NOV7-1');
  assert.ok(nov7Row);
  assert.equal(nov7Row.auditStatus, 'HISTORICAL_CANDIDATE');
  assert.equal(nov7Row.candidates[0].supabaseId, 'shp-nov7-1');
  assert.equal(nov7Row.candidates[0].wibDate, '2026-11-07');

  // Verify existing exact match preserves ID and payment status
  const exactRow1 = preview.rows.find((r) => r.sheetOrderNo === 'KD-EX-1');
  assert.ok(exactRow1);
  assert.equal(exactRow1.matchedSupabaseId, 'shp-exact-1');
  assert.equal(exactRow1.matchedPaymentStatus, 'PAID');
});

test('Double import idempotency, NEEDS_CHECK blocking, doubtful override guard, and gm_pay_order_status preservation', async () => {
  const existingOrders: ExistingOrderRecord[] = [
    {
      id: 'shp-existing-paid',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'Toko Lama',
      buyer_name: 'Budi',
      service_type: 'Report IG',
      quantity: 100,
      target_link: 'https://instagram.com/p/EXISTING1',
      formatted_text: '',
      status: 'DONE',
      created_at: '2026-11-29T10:00:00+07:00',
    },
    {
      id: 'shp-doubt-cand',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'Toko Ragu',
      buyer_name: 'Ani',
      service_type: 'Report IG',
      quantity: 50,
      target_link: 'https://instagram.com/p/DOUBT1',
      formatted_text: '',
      status: 'DONE',
      created_at: '2026-11-28T10:00:00+07:00',
    },
  ];
  const storage = new MockImportStorage(existingOrders, {
    'shp-existing-paid': 'PAID',
  });

  const csvText = [
    'Tanggal,No Order,Nama Toko,Nama Klien,LINK Target,SPAM,Order,Worker,Admin,Status Bayar',
    '29/11/2026,ORD-MATCH-1,Toko Lama,Budi,https://instagram.com/p/EXISTING1,Report IG,100,W1,Era,BELUM BAYAR',
    '29/11/2026,,Toko Kosong,Sari,https://instagram.com/p/MISSING1,Report IG,100,W1,Era,LUNAS',
    '29/11/2026,ORD-DUP-1,Toko Dup A,Andi,https://instagram.com/p/DUP1,Report IG,100,W1,Era,LUNAS',
    '29/11/2026,ORD-DUP-1,Toko Dup B,Andi,https://instagram.com/p/DUP2,Report IG,100,W1,Era,LUNAS',
    '29/11/2026,ORD-DOUBT-1,Toko Ragu,Ani,https://instagram.com/p/DOUBT1,Report IG,50,W1,Era,LUNAS',
    '29/11/2026,ORD-NEW-UNPAID,Toko Baru 1,Dian,https://instagram.com/p/NEW3898,Report IG,120,W2,Cika,BELUM BAYAR',
    '29/11/2026,ORD-NEW-PAID,Toko Baru 2,Rina,https://tiktok.com/@rina/video/3900,Report TikTok,250,W2,Vira,LUNAS',
  ].join('\n');

  const preview1 = await generateImportPreview(storage, {
    sourceType: 'csv',
    sourceName: 'keloladata-nov29.csv',
    tabName: 'KELOLADATA',
    csvText,
    orderTypeFilter: 'REPORT_ALL_SOSMED',
  });

  const matchRow = preview1.rows.find((r) => r.sheetOrderNo === 'ORD-MATCH-1')!;
  const missingRow = preview1.rows.find((r) => r.storeName === 'Toko Kosong')!;
  const dupRows = preview1.rows.filter((r) => r.sheetOrderNo === 'ORD-DUP-1');
  const doubtRow = preview1.rows.find((r) => r.sheetOrderNo === 'ORD-DOUBT-1')!;
  const newUnpaidRow = preview1.rows.find((r) => r.sheetOrderNo === 'ORD-NEW-UNPAID')!;
  const newPaidRow = preview1.rows.find((r) => r.sheetOrderNo === 'ORD-NEW-PAID')!;

  assert.equal(matchRow.auditStatus, 'MATCHED');
  assert.equal(missingRow.auditStatus, 'NEEDS_CHECK');
  assert.equal(dupRows.length, 2);
  assert.equal(dupRows[0].auditStatus, 'NEEDS_CHECK');
  assert.equal(doubtRow.auditStatus, 'DOUBTFUL_CANDIDATE');
  assert.equal(newUnpaidRow.auditStatus, 'UNMATCHED_NEW');
  assert.equal(newPaidRow.auditStatus, 'UNMATCHED_NEW');

  // Attempt confirm including all keys WITHOUT doubtful override
  const confirm1 = await executeConfirmImport(storage, {
    sourceType: 'csv',
    sourceName: 'keloladata-nov29.csv',
    tabName: 'KELOLADATA',
    csvText,
    orderTypeFilter: 'REPORT_ALL_SOSMED',
    selectedRowKeys: preview1.rows.map((r) => r.rowKey),
    allowDoubtfulOverrides: [],
    confirmedBy: 'era',
  });

  assert.equal(confirm1.success, true);
  assert.equal(confirm1.importedCount, 2); // Only ORD-NEW-UNPAID and ORD-NEW-PAID
  assert.equal(confirm1.skippedCount, 1); // ORD-MATCH-1 preserved
  assert.equal(confirm1.blockedCount, 4); // missing + 2 duplicate + 1 doubtful without override
  assert.equal(confirm1.failedCount, 0);

  // Verify existing order & its original PAID status were NOT overwritten by sheet's BELUM BAYAR
  assert.equal(storage.payStatuses['shp-existing-paid'].paymentStatus, 'PAID');
  // Verify newly imported orders carried original sheet payment statuses
  assert.equal(storage.payStatuses[newUnpaidRow.deterministicId].paymentStatus, 'UNPAID');
  assert.equal(storage.payStatuses[newPaidRow.deterministicId].paymentStatus, 'PAID');

  const ordersCountAfterFirstImport = storage.orders.length;
  const paymentWriteCallsAfterFirst = storage.paymentWriteCalls;

  // Run confirm a SECOND time with same source + order numbers -> idempotent!
  const confirm2 = await executeConfirmImport(storage, {
    sourceType: 'csv',
    sourceName: 'keloladata-nov29.csv',
    tabName: 'KELOLADATA',
    csvText,
    orderTypeFilter: 'REPORT_ALL_SOSMED',
    selectedRowKeys: [newUnpaidRow.rowKey, newPaidRow.rowKey],
    confirmedBy: 'era',
  });

  assert.equal(confirm2.success, true);
  assert.equal(confirm2.importedCount, 0);
  assert.equal(confirm2.skippedCount, 2);
  assert.equal(storage.orders.length, ordersCountAfterFirstImport);
  assert.equal(storage.paymentWriteCalls, paymentWriteCallsAfterFirst); // No duplicate bill writes!
});

test('Payment status write failure triggers shopee_orders rollback and returns failure (never success)', async () => {
  const storage = new MockImportStorage([], {});
  storage.failAllPaymentWrites = true;

  const csvText = [
    'Tanggal,No Order,Nama Toko,Nama Klien,LINK Target,SPAM,Order,Worker,Admin,Status Bayar',
    '29/11/2026,ORD-FAIL-1,Toko Gagal,Dian,https://instagram.com/p/FAIL1,Report IG,100,W1,Era,LUNAS',
  ].join('\n');

  const preview = await generateImportPreview(storage, {
    sourceType: 'csv',
    sourceName: 'fail-test.csv',
    tabName: 'KELOLADATA',
    csvText,
  });

  const confirmFail = await executeConfirmImport(storage, {
    sourceType: 'csv',
    sourceName: 'fail-test.csv',
    tabName: 'KELOLADATA',
    csvText,
    selectedRowKeys: [preview.rows[0].rowKey],
    confirmedBy: 'era',
  });

  assert.equal(confirmFail.success, false);
  assert.equal(confirmFail.importedCount, 0);
  assert.equal(confirmFail.failedCount, 1);
  assert.equal(confirmFail.results[0].outcome, 'FAILED_PAYMENT_STATUS');
  assert.equal(confirmFail.results[0].rollbackSucceeded, true);
  // Confirm zero orphan rows were left in shopee_orders after rollback
  assert.equal(storage.orders.length, 0);

  // Also test missing server secret key blocks confirm safely
  storage.failAllPaymentWrites = false;
  storage.secretKeyAvailable = false;
  const confirmNoSecret = await executeConfirmImport(storage, {
    sourceType: 'csv',
    sourceName: 'fail-test.csv',
    tabName: 'KELOLADATA',
    csvText,
    selectedRowKeys: [preview.rows[0].rowKey],
  });
  assert.equal(confirmNoSecret.success, false);
  assert.equal(storage.orders.length, 0);
});

test('Worker bot sheets sync (REPORT ALL SOSMED & JASA SPAM WHATSAPP): 08 vs 628 phones, No Target vs Link Bukti, WAITING_TAKE, cutoff 2026-12-01, and webhook matching', async () => {
  // Verify column detection grabs No Target (col 4) and ignores Link Bukti (col 10)
  const waCols = detectColumns([
    'Tanggal',
    'No Order',
    'Nama Toko',
    'Nama Klien',
    'No Target',
    'SPAM',
    'Order',
    'Worker',
    'Admin',
    'LIMIT',
    'Link Bukti',
  ]);
  assert.equal(waCols.linkIdx, 4);
  assert.equal(waCols.workerIdx, 7);
  assert.equal(waCols.noOrderIdx, 1);

  // Phone normalization: 08... <-> 628... / +628... / o8... / hyphens
  const pLocal = normalizeTargetLink('0812-2084-4430');
  const p62 = normalizeTargetLink('6281220844430');
  const pPlus62 = normalizeTargetLink('+62 812 2084 4430');
  const pTypoO = normalizeTargetLink('o81220844430');
  assert.equal(pLocal.resourceKey, 'phone:6281220844430');
  assert.equal(p62.resourceKey, 'phone:6281220844430');
  assert.equal(pPlus62.resourceKey, 'phone:6281220844430');
  assert.equal(pTypoO.resourceKey, 'phone:6281220844430');

  const existingOrders: ExistingOrderRecord[] = [
    // Old Nov 30 order should be skipped by 2026-12-01 cutoff
    {
      id: 'ord-nov30-old',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'LAMA',
      buyer_name: 'lama',
      service_type: 'Report Instagram',
      quantity: 100,
      target_link: 'https://www.instagram.com/oldpost/',
      formatted_text: '',
      created_at: '2026-11-30T10:00:00+07:00',
    },
    // Dec 1 BUZZ / aulia WA Spam order (saved as 08..., no worker yet)
    {
      id: '2966-buzz-aulia',
      order_type: 'SPAM_WA',
      store_name: 'BUZZ',
      buyer_name: 'aulia',
      service_type: 'chat',
      quantity: 1,
      target_link: '081220844430',
      formatted_text: '',
      created_at: '2026-12-01T13:04:00Z', // 20:04 WIB Dec 1
    },
    // Dec 1 EDV / henny 2 Report IG order (saved without tracking param)
    {
      id: '3070-edv-henny2',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'EDV',
      buyer_name: 'henny 2',
      service_type: 'Report Instagram',
      quantity: 200,
      target_link: 'https://www.instagram.com/matth_target/',
      formatted_text: '',
      created_at: '2026-12-01T11:25:00Z', // 18:25 WIB Dec 1
    },
    // Dec 1 MDK / lovelyst0re_ Report IG order
    {
      id: '2943-mdk-lovely',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'MDK',
      buyer_name: 'lovelyst0re_',
      service_type: 'Report Instagram',
      quantity: 100,
      target_link: 'https://www.instagram.com/fkaun_target/',
      formatted_text: '',
      created_at: '2026-12-01T08:54:00Z', // 15:54 WIB Dec 1
    },
    // Dec 1 WA order where Sheet has #ERROR! in No Target -> fallback by Store+Buyer+Qty+WIB date
    {
      id: '2999-err-fallback',
      order_type: 'SPAM_WA',
      store_name: 'KLS',
      buyer_name: 'rina',
      service_type: 'chat',
      quantity: 2,
      target_link: '085611223344',
      formatted_text: '',
      created_at: '2026-12-01T09:00:00Z',
    },
  ];

  const storage = new MockImportStorage(existingOrders);

  const sosmedCsvText = [
    'Tanggal,No Order,Nama Toko,Nama Klien,LINK Target,SPAM,Order,Worker,Admin,LIMIT,TOTAL',
    '30/11/2026,OLD999,LAMA,lama,https://www.instagram.com/oldpost/,Report IG,100,budi,Era,100,100',
    '01/12/2026,EDV208,EDV,henny 2,https://www.instagram.com/matth_target/?lqvp=xyz,Report Instagram,200,reh,Arok,200,200',
    '01/12/2026,MDK638,MDK,lovelyst0re_,https://instagram.com/fkaun_target/?dmpr=99,Report Instagram,100,reh,Cika,100,100',
  ].join('\n');

  const spamWaCsvText = [
    'Tanggal,No Order,Nama Toko,Nama Klien,No Target,SPAM,Order,Worker,Admin,LIMIT,Link Bukti',
    '01/12/2026,BUZZ252,BUZZ,aulia,6281220844430,chat,1,,Arok,,https://drive.google.com/bukti1',
    '01/12/2026,KLS101,KLS,rina,#ERROR!,chat,2,deky,Arok,,',
  ].join('\n');

  // Step 1: Dry-run preview should NOT mutate storage orders
  const preview = await syncWorkersFromBotSheets(storage, {
    sourceType: 'csv',
    sosmedCsvText,
    spamWaCsvText,
    minWibDate: '2026-12-01',
    dryRun: true,
  });

  assert.equal(preview.success, true);
  assert.equal(preview.filteredOutOldRows, 1); // 30/11/2026 filtered out
  assert.equal(preview.matchedCount, 4);
  assert.equal(preview.updatedWorkersCount, 3); // EDV208 (reh), MDK638 (reh), KLS101 (deky)
  assert.equal(preview.waitingTakeCount, 1); // BUZZ252 has empty Worker column
  assert.equal(preview.updatedWorkOrdersCount, 4);
  assert.equal(storage.orders.find((o) => o.id === '3070-edv-henny2')?.worker_id, undefined);

  // Step 2: Live apply writes worker_id & work_order, leaves WAITING_TAKE worker empty
  const apply1 = await syncWorkersFromBotSheets(storage, {
    sourceType: 'csv',
    sosmedCsvText,
    spamWaCsvText,
    minWibDate: '2026-12-01',
    dryRun: false,
  });

  assert.equal(apply1.success, true);
  assert.equal(apply1.updatedWorkersCount, 3);
  assert.equal(apply1.waitingTakeCount, 1);
  assert.equal(storage.orders.find((o) => o.id === '3070-edv-henny2')?.worker_id, 'reh');
  assert.equal(storage.orders.find((o) => o.id === '3070-edv-henny2')?.work_order, 'EDV208');
  assert.equal(storage.orders.find((o) => o.id === '2943-mdk-lovely')?.worker_id, 'reh');
  assert.equal(storage.orders.find((o) => o.id === '2999-err-fallback')?.worker_id, 'deky');

  const buzzOrder = storage.orders.find((o) => o.id === '2966-buzz-aulia')!;
  assert.equal(buzzOrder.worker_id, undefined);
  assert.equal(buzzOrder.work_order, 'BUZZ252');

  // Step 3: Webhook matches when worker later takes BUZZ252 in WA group
  const webhookMatched = matchWebhookShopeeOrder(storage.orders, {
    no_order: 'BUZZ252',
    no_target: '6281220844430',
    store_name: 'BUZZ',
    buyer_name: 'aulia',
    quantity: 1,
    tanggal: '01/12/2026',
  });
  assert.ok(webhookMatched);
  assert.equal(webhookMatched.id, '2966-buzz-aulia');

  // Step 4: Re-running sync is idempotent (ALREADY_SYNCED / WAITING_TAKE)
  const apply2 = await syncWorkersFromBotSheets(storage, {
    sourceType: 'csv',
    sosmedCsvText,
    spamWaCsvText,
    minWibDate: '2026-12-01',
    dryRun: false,
  });
  assert.equal(apply2.updatedWorkersCount, 0);
  assert.equal(apply2.alreadySyncedCount, 3);
  assert.equal(apply2.waitingTakeCount, 1);
});

test('Old data matching (minWibDate empty), WA734/NA161 screenshot matching, sheet-first auto-create & idempotency, and cleanWorkerValue', async () => {
  assert.equal(cleanWorkerValue('-'), '');
  assert.equal(cleanWorkerValue('null'), '');
  assert.equal(cleanWorkerValue('Romo'), 'Romo');

  const existingOrders: ExistingOrderRecord[] = [
    // Historical Nov 29 order (data lama) without worker_id/work_order yet
    {
      id: 'shp-nov29-lama',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'EDV',
      buyer_name: 'klienlama',
      service_type: 'Report Instagram',
      quantity: 150,
      target_link: 'https://www.instagram.com/lama_target/',
      formatted_text: '',
      created_at: '2026-11-29T10:00:00+07:00',
    },
    // Screenshot WA734 case: text target 'ada 12 link' with matching WA / free / 54 / Dec 1
    {
      id: 'shp-7371-wa734',
      order_type: 'SPAM_WA',
      store_name: 'WA',
      buyer_name: 'free',
      service_type: 'Chat',
      quantity: 54,
      target_link: 'ada 12 link',
      formatted_text: '',
      created_at: '2026-12-01T21:35:00+07:00',
    },
    // Screenshot NA161 case
    {
      id: 'shp-6349-na161',
      order_type: 'REPORT_ALL_SOSMED',
      store_name: 'NA',
      buyer_name: 'blah2',
      service_type: 'Report Tiktok',
      quantity: 200,
      target_link: 'https://vm.tiktok.com/ZS95dT4Cp9nan-W5weR/',
      formatted_text: '',
      created_at: '2026-12-01T21:33:00+07:00',
    },
  ];

  const storage = new MockImportStorage(existingOrders);

  const sosmedCsvText = [
    'Tanggal,No Order,Nama Toko,Nama Klien,LINK Target,SPAM,Order,Worker,Admin,LIMIT,TOTAL',
    // Historical data lama row (Nov 29) -> matches shp-nov29-lama when minWibDate is ''
    '29/11/2026,EDV150,EDV,klienlama,https://instagram.com/lama_target/?hvrq=abc,Report IG,150,budi,Era,150,150',
    // Screenshot rows
    '01/12/2026,NA161,NA,blah2,https://vm.tiktok.com/ZS95dT4Cp9nan-W5weR/,report tt,200,reh,ciel,LIMIT,1600',
    '01/12/2026,WA734,WA,free,ada 12 link,komen Ig,54,Dana,ciel,2,64',
    // Sheet-first order (2026-12-01) NOT in Supabase yet -> should be auto-created on Web GM!
    '2026-12-01,MDK666,MDK,kicu42tjmk,https://www.facebook.com/share/p/1MDK666/,report facebook,150,Romo,ciel,4,200',
    // Sheet-first historical unmatched row (< 2026-12-01) -> should stay unmatched, NOT auto-created
    '2026-11-28,OLD001,TOKOOLD,lama2,https://www.instagram.com/old_unmatched/,report ig,100,Romo,Era,1,100',
  ].join('\n');

  const apply1 = await syncWorkersFromBotSheets(storage, {
    sourceType: 'csv',
    sosmedCsvText,
    minWibDate: '',
    autoCreateMissing: true,
    autoCreateMinWibDate: '2026-12-01',
    dryRun: false,
  });

  assert.equal(apply1.success, true);
  assert.equal(apply1.matchedCount, 3); // shp-nov29-lama, shp-6349-na161, shp-7371-wa734
  assert.equal(apply1.updatedWorkersCount, 3);
  assert.equal(apply1.createdOrdersCount, 1); // MDK666 auto-created
  assert.equal(apply1.unmatchedCount, 1); // OLD001 (< 2026-12-01) not auto-created

  const oldMatched = storage.orders.find((o) => o.id === 'shp-nov29-lama')!;
  assert.equal(oldMatched.worker_id, 'budi');
  assert.equal(oldMatched.work_order, 'EDV150');

  const wa734 = storage.orders.find((o) => o.id === 'shp-7371-wa734')!;
  assert.equal(wa734.worker_id, 'Dana');
  assert.equal(wa734.work_order, 'WA734');

  const na161 = storage.orders.find((o) => o.id === 'shp-6349-na161')!;
  assert.equal(na161.worker_id, 'reh');
  assert.equal(na161.work_order, 'NA161');

  const sheetFirstCreated = storage.orders.find((o) => o.work_order === 'MDK666')!;
  assert.ok(sheetFirstCreated);
  assert.equal(sheetFirstCreated.worker_id, 'Romo');
  assert.equal(sheetFirstCreated.created_by, 'cika'); // 'ciel' mapped cleanly to 'cika'
  assert.equal(sheetFirstCreated.store_name, 'MDK');

  // Re-running sync is strictly idempotent: 0 new creates, 0 updates, 4 alreadySynced
  const apply2 = await syncWorkersFromBotSheets(storage, {
    sourceType: 'csv',
    sosmedCsvText,
    minWibDate: '',
    autoCreateMissing: true,
    autoCreateMinWibDate: '2026-12-01',
    dryRun: false,
  });
  assert.equal(apply2.createdOrdersCount, 0);
  assert.equal(apply2.updatedWorkersCount, 0);
  assert.equal(apply2.alreadySyncedCount, 4);
  assert.equal(storage.orders.filter((o) => o.work_order === 'MDK666').length, 1);
});

test('strict sheet sync and private assignment handle H±1 midnight WIB, buyer suffix (3), hyphenated dates, and cross-tab rows without duplicates', async (t) => {
  assert.equal(parseFlexibleWibDate('2-Des-2026').wibDate, '2026-12-02');
  assert.equal(parseFlexibleWibDate('01-Dec-26').wibDate, '2026-12-01');
  assert.equal(parseFlexibleWibDate('02.12.2026').wibDate, '2026-12-02');

  const screenshotOrder: ExistingOrderRecord = {
    id: 'shp-2895-midnight',
    order_type: 'REPORT_ALL_SOSMED',
    store_name: 'KN',
    buyer_name: 'silvertechpro (3)',
    service_type: 'Report Tiktok',
    quantity: 300,
    target_link: 'http://www.instagram.com/pangka',
    work_order: '',
    worker_id: '',
    formatted_text: '',
    created_by: 'cika',
    created_at: '2026-12-02T01:54:00+07:00',
  };

  // Sheet row logged on 01/12/2026 (H-1) with "silvertechpro" (without "(3)")
  const sheetTab: ParsedSheetTabResult = {
    tabName: 'REPORT ALL SOSMED',
    headers: ['Tanggal', 'No Order', 'Nama Toko', 'Nama Klien', 'LINK Target', 'SPAM', 'Order', 'Worker'],
    rows: [
      {
        rowNumber: 5,
        cells: ['1-Des-2026', 'KN184', 'KN', 'silvertechpro', 'https://www.instagram.com/pangka/?igsh=abc', 'Report Tiktok', '300', 'Romo'],
      },
    ],
  };

  // 1. findAssignmentRow locates the H-1 / suffix-stripped row cleanly
  assert.equal(findAssignmentRow(sheetTab, screenshotOrder, [screenshotOrder]).rowNumber, 5);

  // Guard: distinct numeric tags (2) vs (3) do not cross-match as same buyer if target differs or ambiguous
  const tagTwoOrder: ExistingOrderRecord = {
    ...screenshotOrder,
    id: 'shp-tag2',
    buyer_name: 'silvertechpro (2)',
  };
  assert.throws(
    () => findAssignmentRow(sheetTab, screenshotOrder, [screenshotOrder, tagTwoOrder]),
    /pesanan serupa/
  );

  // 2. strictSheetRows sync matches shp-2895-midnight and populates KN184 + Romo without creating duplicate shp-bot-* order
  const storage = new MockImportStorage([screenshotOrder]);
  const syncRes = await syncWorkersFromBotSheets(storage, {
    prebuiltTabs: [sheetTab],
    strictSheetRows: true,
    minWibDate: '2026-12-01',
    autoCreateMissing: true,
    autoCreateMinWibDate: '2026-12-01',
    dryRun: false,
  });
  assert.equal(syncRes.matchedCount, 1);
  assert.equal(syncRes.updatedWorkOrdersCount, 1);
  assert.equal(syncRes.updatedWorkersCount, 1);
  assert.equal(syncRes.createdOrdersCount, 0);
  assert.equal(storage.orders.length, 1);
  assert.equal(storage.orders[0].work_order, 'KN184');
  assert.equal(storage.orders[0].worker_id, 'Romo');

  // 3. Cross-tab writePrivateAssignment fallback: Report WA in REPORT ALL SOSMED or Report Tiktok in JASA SPAM WHATSAPP
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  });
  const prevEnv = {
    GOOGLE_SERVICE_ACCOUNT_KEY: process.env.GOOGLE_SERVICE_ACCOUNT_KEY,
    WORKER_BOT_SOSMED_SHEET_ID: process.env.WORKER_BOT_SOSMED_SHEET_ID,
    WORKER_BOT_WA_SHEET_ID: process.env.WORKER_BOT_WA_SHEET_ID,
  };
  process.env.GOOGLE_SERVICE_ACCOUNT_KEY = JSON.stringify({ client_email: 'test@example.test', private_key: privateKey });
  process.env.WORKER_BOT_SOSMED_SHEET_ID = 'sosmed_sheet';
  process.env.WORKER_BOT_WA_SHEET_ID = 'wa_sheet';
  t.after(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const waCells = ['01/12/2026', '', 'KN', 'silvertechpro', 'https://www.instagram.com/pangka', 'Report Tiktok', '300', ''];
  const writes: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'mock', expires_in: 3600 });
    const parts = url.pathname.split('/spreadsheets/')[1].split('/values/');
    const sheetId = parts[0];
    const range = decodeURIComponent(parts[1]);
    if (init?.method === 'PUT') {
      const [[value]] = JSON.parse(String(init.body)).values;
      writes.push(`${sheetId}:${range}=${value}`);
      waCells[range.endsWith('H2') ? 7 : 1] = value;
      return Response.json({ updatedData: { values: [[value]] } });
    }
    if (sheetId === 'sosmed_sheet') {
      return Response.json({ values: [['Tanggal', 'No Order', 'Nama Toko', 'Nama Klien', 'LINK Target', 'SPAM', 'Order', 'Worker']] });
    }
    return Response.json({
      values: range.endsWith('A1:Z')
        ? [['Tanggal', 'No Order', 'Nama Toko', 'Nama Klien', 'No Target', 'SPAM', 'Order', 'Worker'], waCells]
        : [waCells],
    });
  });

  await writePrivateAssignment(screenshotOrder, [screenshotOrder], 'work_order', 'KN184');
  await writePrivateAssignment({ ...screenshotOrder, work_order: 'KN184' }, [screenshotOrder], 'worker_id', 'Romo');
  assert.deepEqual(writes, ["wa_sheet:'KELOLADATA'!B2=KN184", "wa_sheet:'KELOLADATA'!H2=Romo"]);
});



