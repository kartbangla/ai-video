import express, { Router } from 'express';
import { one } from '../db.js';
import { rateLimit } from '../auth.js';
import { sha256, hmac, safeEqual, localPhone, toPoisha } from '../util.js';
import { createOrder, requestCall, getStore, getStoreOrder, readOrderInput, InputError } from '../orders.js';
import { queuedCall } from './queries.js';

export const intakeRoutes = Router();
const limit = rateLimit(600, 60_000);

const apiStore = (req, res, next) => {
  const key = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '')?.[1];
  req.store = key && one('SELECT * FROM stores WHERE api_key_hash = ?', sha256(key));
  return req.store ? next() : res.status(401).json({ error: 'API key সঠিক নয়' });
};
const view = (o) => {
  const call = queuedCall(o.id);
  return {
    id: o.id, order_id: o.external_id, status: o.status, status_note: o.status_note,
    customer: { name: o.customer_name, phone: localPhone(o.phone), address: o.address },
    items: o.items.map((i) => ({ ...i, price: i.price / 100 })), total: o.total / 100,
    next_call_at: call ? new Date(call.due_at).toISOString() : null,
  };
};

intakeRoutes.post('/api/v1/orders', limit, apiStore, express.json({ limit: '200kb' }), (req, res) => {
  const { order, created } = createOrder(req.store, readOrderInput(req.body), 'api');
  res.status(created ? 201 : 200).json(view(order));
});
intakeRoutes.post('/api/v1/integrations/call-requests', limit, apiStore, express.json({ limit: '200kb' }), (req, res) => {
  const { order, created } = requestCall(req.store, req.body);
  res.status(created ? 201 : 200).json(view(order));
});
intakeRoutes.get('/api/v1/orders/:id', limit, apiStore, (req, res) => {
  const o = getStoreOrder(req.store.id, req.params.id);
  return o ? res.json(view(o)) : res.status(404).json({ error: 'অর্ডার পাওয়া যায়নি' });
});

/** WooCommerce signs the raw body with the webhook secret. */
intakeRoutes.post('/hooks/woocommerce/:store', limit, express.raw({ type: () => true, limit: '1mb' }), (req, res) => {
  const store = getStore(req.params.store);
  if (!store) return res.status(404).json({ error: 'not found' });
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  // Saving the webhook in WooCommerce sends an unsigned "webhook_id=.." ping that must get a 200.
  if (!req.get('x-wc-webhook-topic') && /^webhook_id=\d+$/.test(raw.toString())) return res.json({ ok: true });
  if (!safeEqual(req.get('x-wc-webhook-signature'), hmac('sha256', store.signing_secret, raw, 'base64'))) return res.status(401).json({ error: 'signature মেলেনি' });
  if (req.get('x-wc-webhook-topic') !== 'order.created') return res.json({ ignored: true });
  let w;
  try { w = JSON.parse(raw); } catch { throw new InputError('JSON পড়া যায়নি'); }
  const ship = w.shipping?.address_1 ? w.shipping : w.billing ?? {};
  const input = readOrderInput({
    order_id: w.id, total: w.total, note: w.customer_note,
    customer: {
      name: [w.billing?.first_name, w.billing?.last_name].filter(Boolean).join(' '), phone: w.billing?.phone,
      address: [ship.address_1, ship.address_2, ship.city, ship.postcode].filter(Boolean).join(', '),
    },
    items: w.line_items?.map((i) => ({
      name: i.name, qty: i.quantity,
      // Size, colour and other choices; keys starting with _ are WooCommerce internals
      details: (i.meta_data ?? []).filter((m) => m.display_key && !String(m.key).startsWith('_') && typeof m.display_value === 'string').map((m) => `${m.display_key}: ${m.display_value}`).join(', '),
      price: i.price ?? (toPoisha(i.total) ?? 0) / 100 / (i.quantity || 1) })),
  });
  const { order, created } = createOrder(store, input, 'woocommerce');
  res.status(created ? 201 : 200).json({ id: order.id, status: order.status });
});

intakeRoutes.use((err, req, res, next) => {
  if (err instanceof InputError) return res.status(422).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON পড়া যায়নি' });
  return next(err);
});
