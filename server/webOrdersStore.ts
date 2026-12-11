import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { Order, PaymentStatus, Product } from '../src/types';
import { getServerSupabaseConfig } from './reportSosmedImport';

const WEB_ORDERS_BUCKET = 'gm-agency-sync';
const WEB_ORDERS_FILE = 'orders/web-orders-v1.json';
const MIGRATED_TO_REVIEW_ORDER_IDS = new Set(['ord-233232']);

export function sanitizeOrderText(val: unknown, maxLen = 3000): string {
  if (val === undefined || val === null) return '';
  return String(val)
    .slice(0, maxLen)
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+\s*=/gi, '')
    .trim();
}

export function isDummyOrder(o: any): boolean {
  if (!o) return true;
  const dummyIds = [
    'ord-1001',
    'ord-1002',
    'ord-1003',
    'ord-1004',
    'ord-1005',
    'ord-1',
    'ord-2',
    'ord-3',
    'dummy-1',
    'dummy-2',
  ];
  if (dummyIds.includes(String(o.id))) return true;
  const dummyNames = [
    'budi santoso',
    'siti rahma',
    'randi wijaya',
    'agus salim',
    'dewi lestari',
    'john doe',
    'jane doe',
    'test order',
    'dummy',
  ];
  const buyer = String(o.buyer_name || o.customer_name || '').toLowerCase().trim();
  if (
    dummyNames.some(
      (name) =>
        buyer === name ||
        buyer.includes('dummy') ||
        buyer.includes('sample') ||
        buyer.includes('contoh order')
    )
  ) {
    return true;
  }
  const notes = String(o.notes || '').toLowerCase();
  if (notes.includes('dummy') || notes.includes('contoh order') || notes.includes('sample order')) {
    return true;
  }
  return false;
}

export interface WebOrderSnapshot {
  orders: Order[];
  deletedOrders: string[];
}

export interface WebOrderStorageAdapter {
  hasSecretKey(): boolean;
  loadSnapshot(): Promise<WebOrderSnapshot>;
  saveSnapshot(snapshot: WebOrderSnapshot): Promise<{ error: string | null }>;
  readOrdersTable(): Promise<{ available: boolean; orders: Order[] }>;
  upsertOrderRow(order: Order): Promise<{ available: boolean; error: string | null }>;
  deleteOrderRow(id: string): Promise<{ available: boolean; error: string | null }>;
  readLocalDb(): { orders: Order[]; deleted_orders: string[] };
  writeLocalDb(updater: (db: { orders: Order[]; deleted_orders: string[] }) => void): void;
}

export interface CreateWebOrderInput {
  id?: string;
  product_id?: string;
  product_name?: string;
  buyer_name?: string;
  phone_number?: string;
  notes?: string;
  target_link?: string;
  target_spam_phone?: string;
  quantity?: number | string;
  total_price?: number | string;
  payment_status?: string;
  created_at?: string;
  created_by?: string;
}

function isMissingOrdersTableError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes("could not find the table 'public.orders'") ||
    msg.includes('relation "public.orders" does not exist') ||
    msg.includes('relation "orders" does not exist')
  );
}

function isBucketMissingError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return msg.includes('bucket not found') || msg.includes('does not exist');
}

function isObjectNotFoundError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return (msg.includes('not found') || msg.includes('does not exist')) && !msg.includes('bucket');
}

function normalizeOrderRecord(raw: any): Order | null {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  const id = String(raw.id).trim();
  if (!id) return null;
  const paymentStatus: PaymentStatus =
    raw.payment_status === 'PAID'
      ? 'PAID'
      : raw.payment_status === 'FAILED'
      ? 'FAILED'
      : 'PENDING';
  return {
    id,
    product_id: String(raw.product_id || ''),
    product_name: String(raw.product_name || 'Produk'),
    buyer_name: String(raw.buyer_name || ''),
    phone_number: String(raw.phone_number || ''),
    notes: raw.notes ? String(raw.notes) : '',
    target_link: raw.target_link ? String(raw.target_link) : '',
    target_spam_phone: raw.target_spam_phone ? String(raw.target_spam_phone) : '',
    quantity: Math.max(1, Number(raw.quantity) || 1),
    total_price: Math.max(0, Number(raw.total_price) || 0),
    payment_status: paymentStatus,
    created_at: String(raw.created_at || new Date().toISOString()),
    ...(raw.worker_id !== undefined ? { worker_id: raw.worker_id } : {}),
    ...(raw.worker_status !== undefined ? { worker_status: raw.worker_status } : {}),
    ...(raw.worker_proof_url !== undefined ? { worker_proof_url: raw.worker_proof_url } : {}),
    ...(raw.created_by !== undefined ? { created_by: raw.created_by } : {}),
  };
}

function mergeOrdersById(
  sources: Order[][],
  deletedIds: Set<string>
): Order[] {
  const byId = new Map<string, Order>();

  for (const list of sources) {
    for (const raw of list) {
      const normalized = normalizeOrderRecord(raw);
      if (!normalized) continue;
      if (normalized.created_by === '__DELETED__') continue;
      if (deletedIds.has(normalized.id)) continue;
      if (MIGRATED_TO_REVIEW_ORDER_IDS.has(normalized.id)) continue;
      if (isDummyOrder(normalized)) continue;

      const existing = byId.get(normalized.id);
      if (!existing) {
        byId.set(normalized.id, normalized);
      } else {
        byId.set(normalized.id, {
          ...existing,
          ...normalized,
          product_name:
            normalized.product_name && normalized.product_name !== 'Produk'
              ? normalized.product_name
              : existing.product_name,
          total_price:
            normalized.total_price > 0 ? normalized.total_price : existing.total_price,
        });
      }
    }
  }

  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export function createSupabaseWebOrderAdapter(localHelpers: {
  readDatabase: () => any;
  writeDatabase: (data: any) => void;
}): WebOrderStorageAdapter {
  const { url, secretKey, anonKey } = getServerSupabaseConfig();
  const adminClient: SupabaseClient | null = secretKey
    ? createClient(url, secretKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
    : null;
  const fallbackClient: SupabaseClient | null =
    adminClient ||
    (url && anonKey
      ? createClient(url, anonKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        })
      : null);

  let tableDisabled = false;

  const ensurePrivateBucket = async (): Promise<boolean> => {
    if (!adminClient) return false;
    try {
      const { error } = await adminClient.storage.createBucket(WEB_ORDERS_BUCKET, {
        public: false,
      });
      if (!error) return true;
      if (/already exists|duplicate/i.test(error.message)) return true;
    } catch {}
    return false;
  };

  return {
    hasSecretKey(): boolean {
      return Boolean(adminClient);
    },

    async loadSnapshot(): Promise<WebOrderSnapshot> {
      if (!adminClient) return { orders: [], deletedOrders: [] };
      const { data, error } = await adminClient.storage
        .from(WEB_ORDERS_BUCKET)
        .download(WEB_ORDERS_FILE);
      if (error) {
        if (isObjectNotFoundError(error) || isBucketMissingError(error)) {
          return { orders: [], deletedOrders: [] };
        }
        throw new Error(`Gagal membaca snapshot pesanan web: ${error.message}`);
      }
      try {
        const parsed = JSON.parse(await data.text());
        return {
          orders: Array.isArray(parsed?.orders) ? parsed.orders : [],
          deletedOrders: Array.isArray(parsed?.deletedOrders)
            ? parsed.deletedOrders.map(String).filter(Boolean)
            : [],
        };
      } catch {
        return { orders: [], deletedOrders: [] };
      }
    },

    async saveSnapshot(snapshot: WebOrderSnapshot): Promise<{ error: string | null }> {
      if (!adminClient) {
        return { error: 'SUPABASE_SECRET_KEY belum dikonfigurasi.' };
      }
      const payload = JSON.stringify(
        {
          orders: snapshot.orders,
          deletedOrders: snapshot.deletedOrders,
          updated_at: new Date().toISOString(),
        },
        null,
        2
      );

      let uploadRes = await adminClient.storage
        .from(WEB_ORDERS_BUCKET)
        .upload(WEB_ORDERS_FILE, Buffer.from(payload, 'utf-8'), {
          contentType: 'application/json',
          cacheControl: '0',
          upsert: true,
        });

      if (uploadRes.error && isBucketMissingError(uploadRes.error)) {
        const created = await ensurePrivateBucket();
        if (created) {
          uploadRes = await adminClient.storage
            .from(WEB_ORDERS_BUCKET)
            .upload(WEB_ORDERS_FILE, Buffer.from(payload, 'utf-8'), {
              contentType: 'application/json',
              cacheControl: '0',
              upsert: true,
            });
        }
      }

      if (uploadRes.error) {
        return { error: uploadRes.error.message };
      }
      return { error: null };
    },

    async readOrdersTable(): Promise<{ available: boolean; orders: Order[] }> {
      if (!fallbackClient || tableDisabled) {
        return { available: false, orders: [] };
      }
      try {
        const { data, error } = await fallbackClient
          .from('orders')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(5000);
        if (error) {
          if (isMissingOrdersTableError(error)) {
            tableDisabled = true;
            return { available: false, orders: [] };
          }
          return { available: false, orders: [] };
        }
        return { available: true, orders: Array.isArray(data) ? data : [] };
      } catch {
        return { available: false, orders: [] };
      }
    },

    async upsertOrderRow(order: Order): Promise<{ available: boolean; error: string | null }> {
      if (!fallbackClient || tableDisabled) {
        return { available: false, error: null };
      }
      try {
        const { error } = await fallbackClient
          .from('orders')
          .upsert([order], { onConflict: 'id' });
        if (error) {
          if (isMissingOrdersTableError(error)) {
            tableDisabled = true;
            return { available: false, error: null };
          }
          return { available: true, error: error.message };
        }
        return { available: true, error: null };
      } catch (err: any) {
        return { available: true, error: err?.message || 'Gagal menyimpan ke tabel orders.' };
      }
    },

    async deleteOrderRow(id: string): Promise<{ available: boolean; error: string | null }> {
      if (!fallbackClient || tableDisabled) {
        return { available: false, error: null };
      }
      try {
        const { error } = await fallbackClient.from('orders').delete().eq('id', id);
        if (error) {
          if (isMissingOrdersTableError(error)) {
            tableDisabled = true;
            return { available: false, error: null };
          }
          return { available: true, error: error.message };
        }
        return { available: true, error: null };
      } catch (err: any) {
        return { available: true, error: err?.message || 'Gagal menghapus di tabel orders.' };
      }
    },

    readLocalDb() {
      const db = localHelpers.readDatabase();
      return {
        orders: Array.isArray(db.orders) ? db.orders : [],
        deleted_orders: Array.isArray(db.deleted_orders) ? db.deleted_orders : [],
      };
    },

    writeLocalDb(updater) {
      const db = localHelpers.readDatabase();
      if (!Array.isArray(db.orders)) db.orders = [];
      if (!Array.isArray(db.deleted_orders)) db.deleted_orders = [];
      updater(db);
      localHelpers.writeDatabase(db);
    },
  };
}

export function createWebOrdersStore(adapter: WebOrderStorageAdapter) {
  let lock = Promise.resolve();
  const withLock = <T>(op: () => Promise<T>): Promise<T> => {
    const next = lock.then(op);
    lock = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };

  async function loadMergedState(): Promise<{
    orders: Order[];
    deletedIds: Set<string>;
    snapshotMissingAny: boolean;
    needsMigratedPurge: boolean;
  }> {
    const localDb = adapter.readLocalDb();
    let snapshot: WebOrderSnapshot = { orders: [], deletedOrders: [] };
    let snapshotLoadOk = true;
    try {
      snapshot = await adapter.loadSnapshot();
    } catch (err) {
      snapshotLoadOk = false;
      console.warn('[WebOrders] Snapshot load failed, falling back to table/local:', err);
    }

    const tableRes = await adapter.readOrdersTable();
    const deletedIds = new Set<string>([
      ...(localDb.deleted_orders || []).map(String),
      ...(snapshot.deletedOrders || []).map(String),
    ]);
    for (const migratedId of MIGRATED_TO_REVIEW_ORDER_IDS) {
      deletedIds.add(migratedId);
    }

    const orders = mergeOrdersById(
      [localDb.orders, snapshot.orders, tableRes.orders],
      deletedIds
    );

    const snapshotIds = new Set((snapshot.orders || []).map((o) => String(o?.id || '')));
    const snapshotMissingAny =
      snapshotLoadOk && orders.some((o) => !snapshotIds.has(o.id));
    const needsMigratedPurge =
      (localDb.orders || []).some((o) => MIGRATED_TO_REVIEW_ORDER_IDS.has(String(o?.id || ''))) ||
      (snapshot.orders || []).some((o) => MIGRATED_TO_REVIEW_ORDER_IDS.has(String(o?.id || ''))) ||
      (tableRes.orders || []).some((o) => MIGRATED_TO_REVIEW_ORDER_IDS.has(String(o?.id || '')));

    return { orders, deletedIds, snapshotMissingAny, needsMigratedPurge };
  }

  return {
    async listOrders(): Promise<Order[]> {
      const initial = await loadMergedState();
      if (!initial.needsMigratedPurge && (!adapter.hasSecretKey() || !initial.snapshotMissingAny)) {
        return initial.orders;
      }

      return withLock(async () => {
        const current = await loadMergedState();
        const nextDeleted = Array.from(current.deletedIds);
        if (current.needsMigratedPurge) {
          adapter.writeLocalDb((db) => {
            db.deleted_orders = nextDeleted;
            db.orders = current.orders;
          });
          for (const migratedId of MIGRATED_TO_REVIEW_ORDER_IDS) {
            await adapter.deleteOrderRow(migratedId).catch(() => {});
          }
        }
        if (adapter.hasSecretKey() && (current.snapshotMissingAny || current.needsMigratedPurge)) {
          const snapRes = await adapter.saveSnapshot({
            orders: current.orders,
            deletedOrders: nextDeleted,
          });
          if (snapRes.error) {
            console.warn('[WebOrders] Failed to auto-sync local orders to cloud:', snapRes.error);
          }
          for (const order of current.orders) {
            await adapter.upsertOrderRow(order).catch(() => {});
          }
        }
        return current.orders;
      });
    },

    async createOrder(
      input: CreateWebOrderInput,
      catalogProducts: Product[],
      options: { allowCustomStatus?: boolean } = {}
    ): Promise<{ order: Order; persistedDurably: boolean }> {
      return withLock(async () => {
        const { orders: existingOrders, deletedIds } = await loadMergedState();

        const rawProductId = sanitizeOrderText(input.product_id || '', 100);
        const rawProductName = sanitizeOrderText(input.product_name || '', 150);

        const matchedProduct =
          catalogProducts.find((p) => p.id === rawProductId) ||
          (rawProductName
            ? catalogProducts.find(
                (p) => p.name.toLowerCase().trim() === rawProductName.toLowerCase().trim()
              )
            : undefined);

        const qty = Math.max(1, Math.min(Math.round(Number(input.quantity) || 1), 100000));
        const unitPrice = matchedProduct ? Number(matchedProduct.price) || 0 : 0;
        const totalPrice = matchedProduct
          ? Math.max(0, unitPrice * qty)
          : Math.max(0, Number(input.total_price) || 0);
        const productName = matchedProduct?.name || rawProductName || 'Produk';

        const requestedId = sanitizeOrderText(input.id || '', 80);
        let orderId = requestedId || `ord-${Date.now().toString().slice(-6)}`;
        if (
          !requestedId &&
          (existingOrders.some((o) => o.id === orderId) || deletedIds.has(orderId))
        ) {
          orderId = `ord-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
        }

        const buyerName = sanitizeOrderText(input.buyer_name || '', 150);
        const phoneNumber = sanitizeOrderText(input.phone_number || '', 50);
        const targetLink = sanitizeOrderText(input.target_link || '', 1000);
        const targetSpamPhone = sanitizeOrderText(input.target_spam_phone || '', 50);
        const notes = sanitizeOrderText(input.notes || '', 1000);

        const paymentStatus: PaymentStatus =
          options.allowCustomStatus && input.payment_status === 'PAID'
            ? 'PAID'
            : options.allowCustomStatus && input.payment_status === 'FAILED'
            ? 'FAILED'
            : 'PENDING';

        const newOrder: Order = {
          id: orderId,
          product_id: rawProductId || matchedProduct?.id || '',
          product_name: productName,
          buyer_name: buyerName,
          phone_number: phoneNumber,
          notes,
          target_link: targetLink,
          target_spam_phone: targetSpamPhone,
          quantity: qty,
          total_price: totalPrice,
          payment_status: paymentStatus,
          created_at: sanitizeOrderText(input.created_at || '', 64) || new Date().toISOString(),
          ...(input.created_by ? { created_by: sanitizeOrderText(input.created_by, 80) } : {}),
        };

        deletedIds.delete(orderId);
        const nextOrders = mergeOrdersById([existingOrders, [newOrder]], deletedIds);
        const nextDeleted = Array.from(deletedIds);

        adapter.writeLocalDb((db) => {
          db.deleted_orders = nextDeleted;
          db.orders = nextOrders;
        });

        const tableResult = await adapter.upsertOrderRow(newOrder);
        let snapshotSaved = false;
        let snapshotError: string | null = null;

        if (adapter.hasSecretKey()) {
          const snapRes = await adapter.saveSnapshot({
            orders: nextOrders,
            deletedOrders: nextDeleted,
          });
          snapshotSaved = !snapRes.error;
          snapshotError = snapRes.error;
        }

        const tableSaved = tableResult.available && !tableResult.error;
        const persistedDurably = snapshotSaved || tableSaved;

        if (adapter.hasSecretKey() && !persistedDurably) {
          throw new Error(
            snapshotError ||
              tableResult.error ||
              'Gagal menyimpan pesanan web ke penyimpanan cloud.'
          );
        }

        return { order: newOrder, persistedDurably };
      });
    },

    async updateOrder(id: string, patch: Partial<Order>): Promise<Order> {
      return withLock(async () => {
        const cleanId = sanitizeOrderText(id, 100);
        const { orders: existingOrders, deletedIds } = await loadMergedState();
        const existing = existingOrders.find((o) => o.id === cleanId);

        const nextPaymentStatus: PaymentStatus =
          patch.payment_status === 'PAID' ||
          patch.payment_status === 'FAILED' ||
          patch.payment_status === 'PENDING'
            ? patch.payment_status
            : existing?.payment_status || 'PENDING';

        const updated: Order = existing
          ? {
              ...existing,
              payment_status: nextPaymentStatus,
              product_id:
                patch.product_id !== undefined
                  ? sanitizeOrderText(patch.product_id, 100)
                  : existing.product_id,
              product_name:
                patch.product_name !== undefined
                  ? sanitizeOrderText(patch.product_name, 150)
                  : existing.product_name,
              buyer_name:
                patch.buyer_name !== undefined
                  ? sanitizeOrderText(patch.buyer_name, 150)
                  : existing.buyer_name,
              phone_number:
                patch.phone_number !== undefined
                  ? sanitizeOrderText(patch.phone_number, 50)
                  : existing.phone_number,
              notes:
                patch.notes !== undefined
                  ? sanitizeOrderText(patch.notes, 1000)
                  : existing.notes,
              target_link:
                patch.target_link !== undefined
                  ? sanitizeOrderText(patch.target_link, 1000)
                  : existing.target_link,
              target_spam_phone:
                patch.target_spam_phone !== undefined
                  ? sanitizeOrderText(patch.target_spam_phone, 50)
                  : existing.target_spam_phone,
              quantity:
                patch.quantity !== undefined
                  ? Math.max(1, Math.min(Math.round(Number(patch.quantity) || 1), 100000))
                  : existing.quantity,
              total_price:
                patch.total_price !== undefined
                  ? Math.max(0, Number(patch.total_price) || 0)
                  : existing.total_price,
              worker_id:
                patch.worker_id !== undefined ? patch.worker_id : existing.worker_id,
              worker_status:
                patch.worker_status !== undefined
                  ? patch.worker_status
                  : existing.worker_status,
              worker_proof_url:
                patch.worker_proof_url !== undefined
                  ? patch.worker_proof_url
                  : existing.worker_proof_url,
            }
          : {
              id: cleanId,
              product_id: sanitizeOrderText(patch.product_id || '', 100),
              product_name: sanitizeOrderText(patch.product_name || 'Produk', 150),
              buyer_name: sanitizeOrderText(patch.buyer_name || '', 150),
              phone_number: sanitizeOrderText(patch.phone_number || '', 50),
              notes: sanitizeOrderText(patch.notes || '', 1000),
              target_link: sanitizeOrderText(patch.target_link || '', 1000),
              target_spam_phone: sanitizeOrderText(patch.target_spam_phone || '', 50),
              quantity: Math.max(1, Math.min(Math.round(Number(patch.quantity) || 1), 100000)),
              total_price: Math.max(0, Number(patch.total_price) || 0),
              payment_status: nextPaymentStatus,
              created_at: sanitizeOrderText(patch.created_at || '', 64) || new Date().toISOString(),
              worker_id: patch.worker_id,
              worker_status: patch.worker_status,
              worker_proof_url: patch.worker_proof_url,
            };

        deletedIds.delete(cleanId);
        const nextOrders = mergeOrdersById([existingOrders, [updated]], deletedIds);
        const nextDeleted = Array.from(deletedIds);

        adapter.writeLocalDb((db) => {
          db.deleted_orders = nextDeleted;
          db.orders = nextOrders;
        });

        await adapter.upsertOrderRow(updated);
        if (adapter.hasSecretKey()) {
          const snapRes = await adapter.saveSnapshot({
            orders: nextOrders,
            deletedOrders: nextDeleted,
          });
          if (snapRes.error) {
            throw new Error(`Gagal menyimpan perubahan pesanan web: ${snapRes.error}`);
          }
        }

        return updated;
      });
    },

    async deleteOrder(id: string): Promise<void> {
      return withLock(async () => {
        const cleanId = sanitizeOrderText(id, 100);
        const { orders: existingOrders, deletedIds } = await loadMergedState();
        deletedIds.add(cleanId);
        const nextOrders = existingOrders.filter((o) => o.id !== cleanId);
        const nextDeleted = Array.from(deletedIds);

        adapter.writeLocalDb((db) => {
          db.deleted_orders = nextDeleted;
          db.orders = nextOrders;
        });

        await adapter.deleteOrderRow(cleanId);
        if (adapter.hasSecretKey()) {
          const snapRes = await adapter.saveSnapshot({
            orders: nextOrders,
            deletedOrders: nextDeleted,
          });
          if (snapRes.error) {
            throw new Error(`Gagal menghapus pesanan web di cloud: ${snapRes.error}`);
          }
        }
      });
    },
  };
}

export type WebCheckoutReviewType = 'G_MAPS' | 'TRIPAD' | 'REVIEW_APPS';
export type WebCheckoutShopeeOrderType = 'SPAM_WA' | 'REPORT_ALL_SOSMED';

export function classifyWebCheckoutTarget(
  productId: string,
  productName: string
): {
  destination: 'maps_orders' | 'shopee_orders' | 'report_maps' | 'web_orders';
  reviewType?: WebCheckoutReviewType;
  shopeeOrderType?: WebCheckoutShopeeOrderType;
  serviceType?: string;
} {
  const id = sanitizeOrderText(productId, 120).toLowerCase();
  const name = sanitizeOrderText(productName, 200).toLowerCase();

  // 1. Review Orders (maps_orders)
  if (id === 'tripadvisor-review' || name.includes('tripadvisor')) {
    return { destination: 'maps_orders', reviewType: 'TRIPAD' };
  }
  if (
    id === 'appstore-review' ||
    name.includes('play store') ||
    name.includes('app store')
  ) {
    return { destination: 'maps_orders', reviewType: 'REVIEW_APPS' };
  }
  if (
    id === 'gmaps-review' ||
    id === 'gmaps-creation' ||
    name.includes('pembuatan titik google maps') ||
    (name.includes('review') &&
      (name.includes('maps') || name.includes('gmaps') || name.includes('google')))
  ) {
    return { destination: 'maps_orders', reviewType: 'G_MAPS' };
  }

  // 2. Report Orders (report_maps)
  if (
    id === 'gmaps-negative-appeal' ||
    name.includes('penghapusan ulasan negatif') ||
    (name.includes('report') && name.includes('maps'))
  ) {
    return { destination: 'report_maps', serviceType: 'G_MAPS' };
  }

  // 3. Report Sosmed & Spam WA (shopee_orders)
  if (
    id === 'wa-buzzer' ||
    name.includes('whatsapp') ||
    name.includes('wa buzzer') ||
    name.includes('spam wa')
  ) {
    return {
      destination: 'shopee_orders',
      shopeeOrderType: 'SPAM_WA',
      serviceType: 'call & chat',
    };
  }
  if (
    id === 'socmed-report' ||
    (name.includes('report') &&
      (name.includes('sosial media') || name.includes('sosmed')))
  ) {
    return {
      destination: 'shopee_orders',
      shopeeOrderType: 'REPORT_ALL_SOSMED',
      serviceType: 'report sosmed',
    };
  }
  if (id === 'socmed-comment' || name.includes('komentar sosial media')) {
    return {
      destination: 'shopee_orders',
      shopeeOrderType: 'REPORT_ALL_SOSMED',
      serviceType: 'komentar sosmed',
    };
  }
  if (
    id === 'digital-voting' ||
    name.includes('voting') ||
    name.includes('polling')
  ) {
    return {
      destination: 'shopee_orders',
      shopeeOrderType: 'REPORT_ALL_SOSMED',
      serviceType: 'voting digital',
    };
  }

  // 4. Pesanan Web (Website creation & fallback)
  return { destination: 'web_orders' };
}

function resolveCheckoutProductAndPricing(
  input: CreateWebOrderInput,
  catalogProducts: Product[]
) {
  const rawProductId = sanitizeOrderText(input.product_id || '', 100);
  const rawProductName = sanitizeOrderText(input.product_name || '', 150);
  const matchedProduct =
    catalogProducts.find((p) => p.id === rawProductId) ||
    (rawProductName
      ? catalogProducts.find(
          (p) => p.name.toLowerCase().trim() === rawProductName.toLowerCase().trim()
        )
      : undefined);

  const qty = Math.max(1, Math.min(Math.round(Number(input.quantity) || 1), 100000));
  const unitPrice = matchedProduct ? Number(matchedProduct.price) || 0 : 0;
  const totalPrice = matchedProduct
    ? Math.max(0, unitPrice * qty)
    : Math.max(0, Number(input.total_price) || 0);
  const productName = matchedProduct?.name || rawProductName || 'Layanan GM Agency';

  const buyerName = sanitizeOrderText(input.buyer_name || '', 150) || 'Pelanggan Web';
  const phoneNumber = sanitizeOrderText(input.phone_number || '', 50);
  const targetLink = sanitizeOrderText(input.target_link || '', 1000);
  const targetSpamPhone = sanitizeOrderText(input.target_spam_phone || '', 50);
  const userNotes = sanitizeOrderText(input.notes || '', 1000);
  const createdAt = sanitizeOrderText(input.created_at || '', 64) || new Date().toISOString();
  const rawRequestedId = sanitizeOrderText(input.id || '', 80);
  const suffix =
    rawRequestedId.replace(/^(ord|map|shp|rep)-/i, '').trim() ||
    Date.now().toString().slice(-6);

  return {
    productId: matchedProduct?.id || rawProductId,
    productName,
    qty,
    totalPrice,
    buyerName,
    phoneNumber,
    targetLink,
    targetSpamPhone,
    userNotes,
    createdAt,
    suffix,
  };
}

export interface WebReviewMapsOrderRow {
  id: string;
  store_name: string;
  client_name: string;
  review_type: WebCheckoutReviewType;
  target_count: number;
  maps_link: string;
  notes: string;
  proof_link: string;
  status: 'PENDING';
  payment_status: 'UNPAID';
  created_by: 'From Web';
  reviewer_accounts: string[];
  created_at: string;
}

export function buildReviewOrderFromWebCheckout(
  input: CreateWebOrderInput,
  catalogProducts: Product[],
  reviewType: WebCheckoutReviewType
): {
  mapsOrder: WebReviewMapsOrderRow;
  invoiceOrder: Order;
} {
  const ctx = resolveCheckoutProductAndPricing(input, catalogProducts);
  const mapId = `map-${ctx.suffix}`;

  const clientLabel = ctx.phoneNumber ? `${ctx.buyerName} (${ctx.phoneNumber})` : ctx.buyerName;
  const storeLabel = ctx.targetLink || ctx.buyerName;
  const formattedPrice = `Rp${ctx.totalPrice.toLocaleString('id-ID')}`;
  const notesParts = [
    ctx.userNotes,
    ctx.productId === 'gmaps-creation' ? ctx.productName : '',
    `Invoice Web: ${mapId}`,
    `Tagihan: ${formattedPrice}`,
  ].filter(Boolean);

  const mapsOrder: WebReviewMapsOrderRow = {
    id: mapId,
    store_name: storeLabel,
    client_name: clientLabel,
    review_type: reviewType,
    target_count: ctx.qty,
    maps_link: ctx.targetLink,
    notes: notesParts.join(' | '),
    proof_link: '',
    status: 'PENDING',
    payment_status: 'UNPAID',
    created_by: 'From Web',
    reviewer_accounts: [],
    created_at: ctx.createdAt,
  };

  const invoiceOrder: Order = {
    id: mapId,
    product_id: ctx.productId,
    product_name: ctx.productName,
    buyer_name: ctx.buyerName,
    phone_number: ctx.phoneNumber,
    notes: ctx.userNotes,
    target_link: ctx.targetLink,
    target_spam_phone: ctx.targetSpamPhone,
    quantity: ctx.qty,
    total_price: ctx.totalPrice,
    payment_status: 'PENDING',
    created_at: ctx.createdAt,
    created_by: 'From Web',
  };

  return { mapsOrder, invoiceOrder };
}

export interface WebShopeeOrderRow {
  id: string;
  order_type: WebCheckoutShopeeOrderType;
  store_name: string;
  buyer_name: string;
  service_type: string;
  quantity: number;
  target_link: string;
  notes: string;
  formatted_text: string;
  worker_id: string;
  work_order: string;
  status: 'PENDING';
  created_by: 'From Web';
  created_at: string;
}

export function buildShopeeOrderFromWebCheckout(
  input: CreateWebOrderInput,
  catalogProducts: Product[],
  orderType: WebCheckoutShopeeOrderType,
  serviceType: string
): {
  shopeeOrder: WebShopeeOrderRow;
  invoiceOrder: Order;
} {
  const ctx = resolveCheckoutProductAndPricing(input, catalogProducts);
  const shpId = `shp-${ctx.suffix}`;
  const isSpamWa = orderType === 'SPAM_WA';
  const storeName = isSpamWa ? 'WA' : 'WEB';
  const buyerLabel = ctx.phoneNumber ? `${ctx.buyerName} (${ctx.phoneNumber})` : ctx.buyerName;
  const resolvedTarget = isSpamWa
    ? ctx.targetSpamPhone || ctx.targetLink
    : ctx.targetLink || ctx.targetSpamPhone;
  const formattedPrice = `Rp${ctx.totalPrice.toLocaleString('id-ID')}`;
  const combinedNotes = [
    ctx.userNotes,
    `Invoice Web: ${shpId}`,
    `Tagihan: ${formattedPrice}`,
  ]
    .filter(Boolean)
    .join(' | ');

  const formattedText = isSpamWa
    ? `Nama St : ${storeName}\nNama Cust : ${buyerLabel}\nNomer Target :${resolvedTarget || '-'}\nSlot : ${ctx.qty}\nOrder : ${serviceType}\nFormat Chat : ${combinedNotes || '-'}`
    : `Nama St : ${storeName}\nNama Cust : ${buyerLabel}\nJenis Jasa : ${serviceType}\nSlot : ${ctx.qty}\nLink Target : \n${resolvedTarget || '-'}\n\nAlasan : ${combinedNotes || '-'}`;

  const shopeeOrder: WebShopeeOrderRow = {
    id: shpId,
    order_type: orderType,
    store_name: storeName,
    buyer_name: buyerLabel,
    service_type: serviceType,
    quantity: ctx.qty,
    target_link: resolvedTarget,
    notes: combinedNotes,
    formatted_text: formattedText,
    worker_id: '',
    work_order: '',
    status: 'PENDING',
    created_by: 'From Web',
    created_at: ctx.createdAt,
  };

  const invoiceOrder: Order = {
    id: shpId,
    product_id: ctx.productId,
    product_name: ctx.productName,
    buyer_name: ctx.buyerName,
    phone_number: ctx.phoneNumber,
    notes: ctx.userNotes,
    target_link: ctx.targetLink,
    target_spam_phone: ctx.targetSpamPhone,
    quantity: ctx.qty,
    total_price: ctx.totalPrice,
    payment_status: 'PENDING',
    created_at: ctx.createdAt,
    created_by: 'From Web',
  };

  return { shopeeOrder, invoiceOrder };
}

export interface WebReportMapRow {
  id: string;
  maps_link: string;
  client_name: string;
  store_name: string;
  service_type: string;
  slot: number;
  reason: string;
  notes: string;
  proof_link: string;
  status: 'PENDING';
  payment_status: 'UNPAID';
  created_by: 'From Web';
  created_at: string;
  updated_at: string;
}

export function buildReportMapFromWebCheckout(
  input: CreateWebOrderInput,
  catalogProducts: Product[],
  serviceType: string
): {
  reportMapOrder: WebReportMapRow;
  invoiceOrder: Order;
} {
  const ctx = resolveCheckoutProductAndPricing(input, catalogProducts);
  const repId = `rep-${ctx.suffix}`;
  const clientLabel = ctx.phoneNumber ? `${ctx.buyerName} (${ctx.phoneNumber})` : ctx.buyerName;
  const formattedPrice = `Rp${ctx.totalPrice.toLocaleString('id-ID')}`;
  const combinedNotes = [
    ctx.userNotes,
    `Invoice Web: ${repId}`,
    `Tagihan: ${formattedPrice}`,
  ]
    .filter(Boolean)
    .join(' | ');

  const reportMapOrder: WebReportMapRow = {
    id: repId,
    maps_link: ctx.targetLink,
    client_name: clientLabel,
    store_name: ctx.targetLink || ctx.buyerName || 'WEB',
    service_type: serviceType,
    slot: ctx.qty,
    reason: ctx.userNotes,
    notes: combinedNotes,
    proof_link: '',
    status: 'PENDING',
    payment_status: 'UNPAID',
    created_by: 'From Web',
    created_at: ctx.createdAt,
    updated_at: ctx.createdAt,
  };

  const invoiceOrder: Order = {
    id: repId,
    product_id: ctx.productId,
    product_name: ctx.productName,
    buyer_name: ctx.buyerName,
    phone_number: ctx.phoneNumber,
    notes: ctx.userNotes,
    target_link: ctx.targetLink,
    target_spam_phone: ctx.targetSpamPhone,
    quantity: ctx.qty,
    total_price: ctx.totalPrice,
    payment_status: 'PENDING',
    created_at: ctx.createdAt,
    created_by: 'From Web',
  };

  return { reportMapOrder, invoiceOrder };
}


