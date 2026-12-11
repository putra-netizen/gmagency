import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order, Product } from '../src/types';
import {
  buildReportMapFromWebCheckout,
  buildReviewOrderFromWebCheckout,
  buildShopeeOrderFromWebCheckout,
  classifyWebCheckoutTarget,
  createWebOrdersStore,
  isDummyOrder,
  WebOrderSnapshot,
  WebOrderStorageAdapter,
} from '../server/webOrdersStore';
import { formatOrderInputerLabel } from '../src/utils/inputerLabel';

class MockWebOrderAdapter implements WebOrderStorageAdapter {
  public secretKey = true;
  public snapshot: WebOrderSnapshot = { orders: [], deletedOrders: [] };
  public tableAvailable = false;
  public tableOrders: Order[] = [];
  public localOrders: Order[] = [];
  public localDeleted: string[] = [];
  public failSnapshotSave = false;
  public failTableWrite = false;

  hasSecretKey(): boolean {
    return this.secretKey;
  }

  async loadSnapshot(): Promise<WebOrderSnapshot> {
    return {
      orders: this.snapshot.orders.map((o) => ({ ...o })),
      deletedOrders: [...this.snapshot.deletedOrders],
    };
  }

  async saveSnapshot(snapshot: WebOrderSnapshot): Promise<{ error: string | null }> {
    if (this.failSnapshotSave) {
      return { error: 'storage upload failed' };
    }
    this.snapshot = {
      orders: snapshot.orders.map((o) => ({ ...o })),
      deletedOrders: [...snapshot.deletedOrders],
    };
    return { error: null };
  }

  async readOrdersTable(): Promise<{ available: boolean; orders: Order[] }> {
    if (!this.tableAvailable) {
      return { available: false, orders: [] };
    }
    return {
      available: true,
      orders: this.tableOrders.map((o) => ({ ...o })),
    };
  }

  async upsertOrderRow(order: Order): Promise<{ available: boolean; error: string | null }> {
    if (!this.tableAvailable) {
      return { available: false, error: null };
    }
    if (this.failTableWrite) {
      return { available: true, error: 'db write error' };
    }
    const idx = this.tableOrders.findIndex((o) => o.id === order.id);
    if (idx === -1) {
      this.tableOrders.push({ ...order });
    } else {
      this.tableOrders[idx] = { ...order };
    }
    return { available: true, error: null };
  }

  async deleteOrderRow(id: string): Promise<{ available: boolean; error: string | null }> {
    if (!this.tableAvailable) {
      return { available: false, error: null };
    }
    if (this.failTableWrite) {
      return { available: true, error: 'db delete error' };
    }
    this.tableOrders = this.tableOrders.filter((o) => o.id !== id);
    return { available: true, error: null };
  }

  readLocalDb(): { orders: Order[]; deleted_orders: string[] } {
    return {
      orders: this.localOrders.map((o) => ({ ...o })),
      deleted_orders: [...this.localDeleted],
    };
  }

  writeLocalDb(updater: (db: { orders: Order[]; deleted_orders: string[] }) => void): void {
    const db = this.readLocalDb();
    updater(db);
    this.localOrders = db.orders;
    this.localDeleted = db.deleted_orders;
  }
}

const SAMPLE_CATALOG: Product[] = [
  {
    id: 'gmaps-review',
    name: 'Review Management Google Maps',
    name_en: 'Google Maps Review Management',
    description: 'Review management',
    description_en: 'Review management',
    price: 5000,
    image_url: 'https://example.com/img.png',
    whatsapp_number: '6285921095666',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'wa-buzzer',
    name: 'Jasa Buzzer WhatsApp Call & Chat',
    name_en: 'WhatsApp Buzzer Call & Chat',
    description: 'WA Buzzer',
    description_en: 'WA Buzzer',
    price: 2000,
    image_url: 'https://example.com/wa.png',
    whatsapp_number: '6285921095666',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'socmed-comment',
    name: 'Manajemen Komentar Sosial Media',
    name_en: 'Social Media Comment Management',
    description: 'Komentar sosmed',
    description_en: 'Social media comments',
    price: 1500,
    image_url: 'https://example.com/comment.png',
    whatsapp_number: '6285921095666',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'gmaps-negative-appeal',
    name: 'Pengajuan Penghapusan Ulasan Negatif Google Maps',
    name_en: 'Google Maps Negative Review Appeal',
    description: 'Hapus ulasan negatif',
    description_en: 'Negative review appeal',
    price: 25000,
    image_url: 'https://example.com/appeal.png',
    whatsapp_number: '6285921095666',
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

test('createOrder computes authoritative price, forces PENDING on public checkout, and survives container wipe via cloud snapshot', async () => {
  const adapter = new MockWebOrderAdapter();
  adapter.tableAvailable = false; // matches live Supabase without public.orders table
  const store = createWebOrdersStore(adapter);

  const { order, persistedDurably } = await store.createOrder(
    {
      id: 'ord-888101',
      product_id: 'gmaps-review',
      product_name: 'Review Management Google Maps',
      buyer_name: 'Dita<script>alert(1)</script>',
      phone_number: '085868686582',
      target_link: 'SNAPY digital printing & fotocopy jakarta selatan - wolter monginsidi',
      notes: 'hanya bintang 5 saja',
      quantity: 25,
      total_price: 1, // tampered client value must be ignored
      payment_status: 'PAID', // tampered client status must be ignored on public checkout
    },
    SAMPLE_CATALOG,
    { allowCustomStatus: false }
  );

  assert.equal(persistedDurably, true);
  assert.equal(order.id, 'ord-888101');
  assert.equal(order.buyer_name, 'Dita');
  assert.equal(order.total_price, 125000);
  assert.equal(order.payment_status, 'PENDING');

  // Simulate Railway container restart/redeploy wiping ephemeral local db.json
  adapter.localOrders = [];
  adapter.localDeleted = [];

  const listAfterRestart = await store.listOrders();
  assert.equal(listAfterRestart.length, 1);
  assert.equal(listAfterRestart[0].id, 'ord-888101');
  assert.equal(listAfterRestart[0].buyer_name, 'Dita');
  assert.equal(listAfterRestart[0].total_price, 125000);
});

test('createOrder dual-writes to public.orders table when available and throws if all durable writes fail with secret key', async () => {
  const adapter = new MockWebOrderAdapter();
  adapter.tableAvailable = true;
  const store = createWebOrdersStore(adapter);

  const res = await store.createOrder(
    {
      product_id: 'gmaps-review',
      buyer_name: 'Rina',
      phone_number: '08123456789',
      target_link: 'https://maps.app.goo.gl/test',
      quantity: 10,
      payment_status: 'PAID',
    },
    SAMPLE_CATALOG,
    { allowCustomStatus: true }
  );

  assert.equal(res.persistedDurably, true);
  assert.equal(res.order.payment_status, 'PAID');
  assert.equal(adapter.tableOrders.length, 1);
  assert.equal(adapter.snapshot.orders.length, 1);

  // Now simulate total cloud failure while secret key is configured
  adapter.failSnapshotSave = true;
  adapter.failTableWrite = true;

  await assert.rejects(
    () =>
      store.createOrder(
        {
          product_id: 'gmaps-review',
          buyer_name: 'Bambang',
          phone_number: '0811111111',
          target_link: 'https://maps.app.goo.gl/fail',
          quantity: 5,
        },
        SAMPLE_CATALOG
      ),
    /storage upload failed/
  );
});

test('updateOrder updates status durably and deleteOrder prevents stale table/local rows from resurrecting', async () => {
  const adapter = new MockWebOrderAdapter();
  adapter.tableAvailable = true;
  const store = createWebOrdersStore(adapter);

  await store.createOrder(
    {
      id: 'ord-555111',
      product_id: 'gmaps-review',
      buyer_name: 'Sari',
      phone_number: '0899999999',
      target_link: 'https://maps.app.goo.gl/sari',
      quantity: 12,
    },
    SAMPLE_CATALOG
  );

  const updated = await store.updateOrder('ord-555111', {
    payment_status: 'PAID',
    notes: 'sudah transfer QRIS',
  });
  assert.equal(updated.payment_status, 'PAID');
  assert.equal(updated.notes, 'sudah transfer QRIS');

  await store.deleteOrder('ord-555111');

  // Inject a stale copy into tableOrders as if an old replica still had it
  adapter.tableOrders.push(updated);
  const afterDelete = await store.listOrders();
  assert.equal(afterDelete.length, 0);
});

test('isDummyOrder filters built-in demo orders while keeping real customer orders', () => {
  assert.equal(isDummyOrder({ id: 'ord-1001', buyer_name: 'Budi Santoso' }), true);
  assert.equal(isDummyOrder({ id: 'ord-233232', buyer_name: 'Dita', notes: 'hanya bintang 5 saja' }), false);
});

test('listOrders promotes seeded local orders to cloud snapshot, respects tombstone, and purges migrated ord-233232', async () => {
  const adapter = new MockWebOrderAdapter();
  adapter.tableAvailable = false;
  adapter.localOrders = [
    {
      id: 'ord-999001',
      product_id: 'jasa-pembuatan-website-bergarans-4371',
      product_name: 'JASA PEMBUATAN WEBSITE BERGARANSI',
      buyer_name: 'Raka',
      phone_number: '081234567890',
      notes: 'company profile',
      target_link: 'https://raka.example.com',
      target_spam_phone: '',
      quantity: 1,
      total_price: 500000,
      payment_status: 'PENDING',
      created_at: '2026-12-11T06:50:00.000Z',
    },
    {
      id: 'ord-233232',
      product_id: 'gmaps-review',
      product_name: 'Review Management Google Maps',
      buyer_name: 'Dita',
      phone_number: '085868686582',
      notes: 'hanya bintang 5 saja',
      target_link: 'SNAPY digital printing & fotocopy jakarta selatan - wolter monginsidi',
      target_spam_phone: '',
      quantity: 25,
      total_price: 125000,
      payment_status: 'PENDING',
      created_at: '2026-12-11T06:50:00.000Z',
    },
  ];
  adapter.snapshot.orders = [adapter.localOrders[1]];
  const store = createWebOrdersStore(adapter);

  const firstList = await store.listOrders();
  assert.equal(firstList.length, 1);
  assert.equal(firstList[0].id, 'ord-999001');
  assert.equal(adapter.snapshot.orders.length, 1);
  assert.equal(adapter.snapshot.orders[0].id, 'ord-999001');
  assert.equal(adapter.localOrders.length, 1);

  await store.deleteOrder('ord-999001');

  // Simulate redeploy where local db.json still contains seed ord-999001
  adapter.localOrders = [firstList[0]];
  adapter.localDeleted = [];
  const afterRedeploy = await store.listOrders();
  assert.equal(afterRedeploy.length, 0);
});

test('classifyWebCheckoutTarget routes each service to its operational table and keeps website orders in Pesanan Web', () => {
  assert.deepEqual(classifyWebCheckoutTarget('gmaps-review', 'Review Management Google Maps'), {
    destination: 'maps_orders',
    reviewType: 'G_MAPS',
  });
  assert.deepEqual(classifyWebCheckoutTarget('gmaps-creation', 'Jasa Pembuatan Titik Google Maps'), {
    destination: 'maps_orders',
    reviewType: 'G_MAPS',
  });
  assert.deepEqual(classifyWebCheckoutTarget('tripadvisor-review', 'Review Management Tripadvisor'), {
    destination: 'maps_orders',
    reviewType: 'TRIPAD',
  });
  assert.deepEqual(classifyWebCheckoutTarget('appstore-review', 'Review Management Play Store & App Store'), {
    destination: 'maps_orders',
    reviewType: 'REVIEW_APPS',
  });
  assert.deepEqual(
    classifyWebCheckoutTarget('gmaps-negative-appeal', 'Pengajuan Penghapusan Ulasan Negatif Google Maps'),
    {
      destination: 'report_maps',
      serviceType: 'G_MAPS',
    }
  );
  assert.deepEqual(classifyWebCheckoutTarget('wa-buzzer', 'Jasa Buzzer WhatsApp Call & Chat'), {
    destination: 'shopee_orders',
    shopeeOrderType: 'SPAM_WA',
    serviceType: 'call & chat',
  });
  assert.deepEqual(classifyWebCheckoutTarget('socmed-report', 'Jasa Report Sosial Media'), {
    destination: 'shopee_orders',
    shopeeOrderType: 'REPORT_ALL_SOSMED',
    serviceType: 'report sosmed',
  });
  assert.deepEqual(classifyWebCheckoutTarget('socmed-comment', 'Manajemen Komentar Sosial Media'), {
    destination: 'shopee_orders',
    shopeeOrderType: 'REPORT_ALL_SOSMED',
    serviceType: 'komentar sosmed',
  });
  assert.deepEqual(classifyWebCheckoutTarget('digital-voting', 'Jasa Voting & Polling Digital'), {
    destination: 'shopee_orders',
    shopeeOrderType: 'REPORT_ALL_SOSMED',
    serviceType: 'voting digital',
  });
  assert.deepEqual(
    classifyWebCheckoutTarget(
      'jasa-pembuatan-website-bergarans-4371',
      'JASA PEMBUATAN WEBSITE BERGARANSI | GRATIS DOMAIN HOSTING DAN EMAIL BISNIS | JASA WEBSITE'
    ),
    { destination: 'web_orders' }
  );
});

test('buildReviewOrderFromWebCheckout formats Review Orders row with From Web attribution and server price', () => {
  const { mapsOrder, invoiceOrder } = buildReviewOrderFromWebCheckout(
    {
      id: 'ord-233232',
      product_id: 'gmaps-review',
      product_name: 'Review Management Google Maps',
      buyer_name: 'Dita',
      phone_number: '085868686582',
      target_link: 'SNAPY digital printing & fotocopy jakarta selatan - wolter monginsidi',
      notes: 'hanya bintang 5 saja',
      quantity: 25,
      total_price: 1,
    },
    SAMPLE_CATALOG,
    'G_MAPS'
  );

  assert.equal(mapsOrder.id, 'map-233232');
  assert.equal(mapsOrder.created_by, 'From Web');
  assert.equal(mapsOrder.review_type, 'G_MAPS');
  assert.equal(mapsOrder.target_count, 25);
  assert.equal(mapsOrder.status, 'PENDING');
  assert.equal(mapsOrder.payment_status, 'UNPAID');
  assert.equal(mapsOrder.client_name, 'Dita (085868686582)');
  assert.match(mapsOrder.notes, /hanya bintang 5 saja/);
  assert.match(mapsOrder.notes, /Rp125\.000/);

  assert.equal(invoiceOrder.id, 'map-233232');
  assert.equal(invoiceOrder.total_price, 125000);
  assert.equal(invoiceOrder.created_by, 'From Web');
});

test('buildShopeeOrderFromWebCheckout routes wa-buzzer to SPAM_WA (store WA) and socmed-comment to REPORT_ALL_SOSMED with From Web attribution', () => {
  const waRes = buildShopeeOrderFromWebCheckout(
    {
      id: 'ord-182047',
      product_id: 'wa-buzzer',
      product_name: 'Jasa Buzzer WhatsApp Call & Chat',
      buyer_name: 'Riri',
      phone_number: '088274471167',
      target_spam_phone: '+62 878-7948-2436',
      quantity: 10,
      total_price: 99,
    },
    SAMPLE_CATALOG,
    'SPAM_WA',
    'call & chat'
  );

  assert.equal(waRes.shopeeOrder.id, 'shp-182047');
  assert.equal(waRes.shopeeOrder.order_type, 'SPAM_WA');
  assert.equal(waRes.shopeeOrder.store_name, 'WA');
  assert.equal(waRes.shopeeOrder.buyer_name, 'Riri (088274471167)');
  assert.equal(waRes.shopeeOrder.target_link, '+62 878-7948-2436');
  assert.equal(waRes.shopeeOrder.service_type, 'call & chat');
  assert.equal(waRes.shopeeOrder.quantity, 10);
  assert.equal(waRes.shopeeOrder.created_by, 'From Web');
  assert.equal(waRes.shopeeOrder.status, 'PENDING');
  assert.match(waRes.shopeeOrder.notes, /Rp20\.000/);
  assert.equal(waRes.invoiceOrder.id, 'shp-182047');
  assert.equal(waRes.invoiceOrder.total_price, 20000);
  assert.equal(waRes.invoiceOrder.created_by, 'From Web');

  const sosmedRes = buildShopeeOrderFromWebCheckout(
    {
      id: 'ord-930726',
      product_id: 'socmed-comment',
      product_name: 'Manajemen Komentar Sosial Media',
      buyer_name: '087836777771',
      phone_number: '087836777771',
      target_link: 'https://youtu.be/EGG_NsoKrZs',
      quantity: 20,
      total_price: 5,
    },
    SAMPLE_CATALOG,
    'REPORT_ALL_SOSMED',
    'komentar sosmed'
  );

  assert.equal(sosmedRes.shopeeOrder.id, 'shp-930726');
  assert.equal(sosmedRes.shopeeOrder.order_type, 'REPORT_ALL_SOSMED');
  assert.equal(sosmedRes.shopeeOrder.store_name, 'WEB');
  assert.equal(sosmedRes.shopeeOrder.service_type, 'komentar sosmed');
  assert.equal(sosmedRes.shopeeOrder.target_link, 'https://youtu.be/EGG_NsoKrZs');
  assert.equal(sosmedRes.shopeeOrder.created_by, 'From Web');
  assert.match(sosmedRes.shopeeOrder.notes, /Rp30\.000/);
  assert.equal(sosmedRes.invoiceOrder.total_price, 30000);
});

test('buildReportMapFromWebCheckout formats Report Orders row with From Web attribution and server price', () => {
  const { reportMapOrder, invoiceOrder } = buildReportMapFromWebCheckout(
    {
      id: 'ord-551100',
      product_id: 'gmaps-negative-appeal',
      product_name: 'Pengajuan Penghapusan Ulasan Negatif Google Maps',
      buyer_name: 'Budi',
      phone_number: '081234567890',
      target_link: 'https://maps.app.goo.gl/test123',
      notes: 'ulasan spam kompetitor',
      quantity: 4,
      total_price: 100,
    },
    SAMPLE_CATALOG,
    'G_MAPS'
  );

  assert.equal(reportMapOrder.id, 'rep-551100');
  assert.equal(reportMapOrder.service_type, 'G_MAPS');
  assert.equal(reportMapOrder.slot, 4);
  assert.equal(reportMapOrder.client_name, 'Budi (081234567890)');
  assert.equal(reportMapOrder.maps_link, 'https://maps.app.goo.gl/test123');
  assert.equal(reportMapOrder.created_by, 'From Web');
  assert.equal(reportMapOrder.status, 'PENDING');
  assert.equal(reportMapOrder.payment_status, 'UNPAID');
  assert.match(reportMapOrder.notes, /Rp100\.000/);
  assert.equal(invoiceOrder.id, 'rep-551100');
  assert.equal(invoiceOrder.total_price, 100000);
});

test('formatOrderInputerLabel displays From Web cleanly without diinput oleh prefix', () => {
  assert.equal(formatOrderInputerLabel('From Web'), 'From Web');
  assert.equal(formatOrderInputerLabel('from_web'), 'From Web');
  assert.equal(formatOrderInputerLabel('era'), 'diinput oleh era');
  assert.equal(formatOrderInputerLabel('adminshp3'), 'diinput oleh vira');
});
