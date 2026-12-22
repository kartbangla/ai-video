import { one, all, run, insert, update, transaction } from './db.js';
import { newId, notify, normalizePhone, text, toPoisha, clampInt } from './util.js';
import { queueDelivery } from './engine/webhooks.js';

export const STATUS = {
  waiting: 'কলের অপেক্ষায়', calling: 'কল চলছে', confirmed: 'কনফার্ম',
  cancelled: 'বাতিল', no_answer: 'ধরেনি', review: 'দেখা দরকার',
};
const FINAL = new Set(['confirmed', 'cancelled', 'no_answer', 'review']);

export const getStore = (id) => one('SELECT * FROM stores WHERE id = ?', id);
const parse = (o) => o && { ...o, items: JSON.parse(o.items) };
export const getOrder = (id) => parse(one('SELECT * FROM orders WHERE id = ?', id));
export const getStoreOrder = (storeId, id) => parse(one('SELECT * FROM orders WHERE id = ? AND store_id = ?', id, storeId));
export const parseOrders = (rows) => rows.map(parse);
export const getProducts = (storeId) => all('SELECT * FROM products WHERE store_id = ? ORDER BY name', storeId);

export const itemsTotal = (items) => items.reduce((s, i) => s + i.price * i.qty, 0);
export const itemsText = (items) => items.map((i) => (i.qty > 1 ? `${i.name} × ${i.qty}` : i.name)).join(', ');

export class InputError extends Error {}

/** Validates an order from outside. Prices arrive in taka. */
export function readOrderInput(b) {
  if (!b || typeof b !== 'object') throw new InputError('JSON body পাওয়া যায়নি');
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 100) throw new InputError('items: ১ থেকে ১০০টি পণ্য দিন');
  const items = b.items.map((i, n) => {
    const price = toPoisha(i?.price), name = text(i?.name, 200), qty = Number(i?.qty ?? 1);
    if (!name) throw new InputError(`items[${n}].name দরকার`);
    if (price === null || price < 0) throw new InputError(`items[${n}].price সঠিক নয়`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10_000) throw new InputError(`items[${n}].qty সঠিক নয়`);
    const details = text(i.details, 500);
    return { name, price, qty, ...(details && { details }) };
  });
  const sum = itemsTotal(items);
  const total = b.total == null ? sum + (toPoisha(b.shipping ?? 0) ?? 0) : toPoisha(b.total);
  if (total === null || total < 0) throw new InputError('total সঠিক নয়');
  return {
    external_id: text(b.order_id, 100) || null,
    customer_name: text(b.customer?.name, 120),
    phone_raw: text(b.customer?.phone, 40),
    address: text(b.customer?.address, 400),
    note: text(b.note, 500),
    items, total, adjustment: total - sum,
  };
}

/** Saves the order and queues its first call. A repeated external_id returns the original order. */
export function createOrder(store, input, source) {
  const now = Date.now();
  const phone = normalizePhone(input.phone_raw);
  const result = transaction(() => {
    if (input.external_id) {
      const dup = one('SELECT id FROM orders WHERE store_id = ? AND external_id = ?', store.id, input.external_id);
      if (dup) return { order: getOrder(dup.id), created: false };
    }
    const id = newId('ord');
    insertOrder(store.id, {
      id, external_id: input.external_id, source,
      customer_name: input.customer_name, phone: phone || input.phone_raw, address: input.address,
      items: input.items, adjustment: input.adjustment, total: input.total, note: input.note,
      status: phone ? 'waiting' : 'review',
      status_note: phone ? '' : 'ফোন নম্বরটি বাংলাদেশি মোবাইল নম্বর নয়, তাই কল যায়নি',
    }, now);
    if (phone) queueCall(store, id, now + store.delay_seconds * 1000, 1);
    return { order: getOrder(id), created: true };
  });
  if (result.created) notify(store.id);
  return result;
}

export function insertOrder(storeId, row, now = Date.now()) {
  const { n } = one('SELECT COALESCE(MAX(number), 1000) + 1 AS n FROM orders WHERE store_id = ?', storeId);
  insert('orders', { store_id: storeId, number: n, ...row, items: JSON.stringify(row.items), created_at: now, updated_at: now });
}

export function queueCall(store, orderId, dueAt, attempt) {
  return insert('calls', {
    id: newId('call'), store_id: store.id, order_id: orderId, direction: 'outbound',
    mode: store.call_mode, attempt, status: 'queued', due_at: dueAt, created_at: Date.now(),
  });
}

export function setStatus(order, status, note = '') {
  update('orders', order.id, { status, status_note: note, updated_at: Date.now() });
  if (FINAL.has(status)) queueDelivery(getOrder(order.id));
  notify(order.store_id);
}

export function setItems(order, items) {
  update('orders', order.id, {
    items: JSON.stringify(items), total: Math.max(0, itemsTotal(items) + order.adjustment), updated_at: Date.now(),
  });
}

/**
 * A site that keeps its own delay, calling hours and retries asks for one call, now.
 * Asking again for the same order calls again, unless a call is already waiting or running.
 */
export function requestCall(store, b) {
  const ref = text(b?.external_id, 100), c = b?.context ?? {};
  if (!ref) throw new InputError('external_id দরকার');
  const known = one('SELECT id FROM orders WHERE store_id = ? AND external_id = ?', store.id, ref);
  if (known && one("SELECT 1 FROM calls WHERE order_id = ? AND status IN ('queued','ringing','active')", known.id)) return { order: getOrder(known.id), created: false };
  const input = known && !c.items?.length ? null : readOrderInput({
    order_id: ref, total: c.total, shipping: c.delivery_charge,
    customer: { name: c.customer_name, phone: b.phone, address: c.address },
    items: c.items?.map?.((i) => ({ ...i, details: [i?.color, i?.details].filter(Boolean).join(', ') })),
  });
  if (!known) return createOrder({ ...store, delay_seconds: 0 }, input, 'call_request');
  if (input) {
    const { external_id: _, phone_raw, items, note: _n, ...rest } = input;
    update('orders', known.id, { ...rest, phone: normalizePhone(phone_raw) || phone_raw, items: JSON.stringify(items) });
  }
  const problem = callNow(store, getOrder(known.id));
  if (problem) throw new InputError(problem);
  return { order: getOrder(known.id), created: false };
}

/** The merchant decides by hand: pending calls are dropped. */
export function decideByHand(order, status) {
  run("UPDATE calls SET status = 'skipped', ended_at = ? WHERE order_id = ? AND status = 'queued'", Date.now(), order.id);
  setStatus(order, status, 'ড্যাশবোর্ড থেকে হাতে করা');
}

export function callNow(store, order) {
  if (!normalizePhone(order.phone)) return 'ফোন নম্বরটি ঠিক নেই';
  if (one("SELECT 1 FROM calls WHERE order_id = ? AND status IN ('ringing','active')", order.id)) return 'এই অর্ডারে এখনই একটি কল চলছে';
  run("UPDATE calls SET status = 'skipped', ended_at = ? WHERE order_id = ? AND status = 'queued'", Date.now(), order.id);
  queueCall(store, order.id, Date.now(), 1);
  setStatus(order, 'waiting');
  return null;
}

export const readSettings = (b, store) => ({
  name: text(b.name, 80) || store.name,
  assistant_name: text(b.assistant_name, 40) || store.assistant_name,
  delay_seconds: clampInt(b.delay_seconds, 1, 90, store.delay_seconds),
  max_attempts: clampInt(b.max_attempts, 1, 5, store.max_attempts),
  retry_minutes: clampInt(b.retry_minutes, 1, 1440, store.retry_minutes),
  delivery_info: text(b.delivery_info, 600),
  instructions: text(b.instructions, 1500),
});
