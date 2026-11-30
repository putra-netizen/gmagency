import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateImportPreview,
  executeConfirmImport,
  ImportStorageAdapter,
  ExistingOrderRecord,
  ParsedSheetTabResult,
  normalizeTargetLink,
  parseFlexibleWibDate,
  toWibDateString,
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
}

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
