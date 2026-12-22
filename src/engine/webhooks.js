import https from 'node:https';
import { lookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { all, insert, update } from '../db.js';
import { newId, hmac } from '../util.js';
import { getStore } from '../orders.js';

const MAX_ATTEMPTS = 5;

// Merchants choose this URL, so it must never reach our own network.
const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(net, bits, 'ipv4');
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
const nestedV4 = new BlockList(); // 6to4 and Teredo wrap IPv4 addresses
nestedV4.addSubnet('2002::', 16, 'ipv6');
nestedV4.addSubnet('2001::', 32, 'ipv6');
export const isPublicAddress = (ip) =>
  isIP(ip) === 4 ? !blocked.check(ip, 'ipv4') : isIP(ip) === 6 && publicV6.check(ip, 'ipv6') && !nestedV4.check(ip, 'ipv6');

export function checkWebhookUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return 'লিংকটি ঠিক নেই'; }
  if (u.protocol !== 'https:') return 'লিংকটি https:// দিয়ে শুরু হতে হবে';
  if (u.username || u.password) return 'লিংকে ইউজারনেম বা পাসওয়ার্ড দেওয়া যাবে না';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) return 'এই ঠিকানায় পাঠানো যাবে না';
  return null;
}

function publicLookup(host, opts, cb) {
  lookup(host, { ...opts, all: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) return cb(new Error('address not allowed'));
    opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });
}

export function queueDelivery(order) {
  if (!getStore(order.store_id).webhook_url) return;
  const id = newId('evt'), now = Date.now();
  const body = JSON.stringify({
    event: 'order.updated', event_id: id,
    order: {
      id: order.id, order_id: order.external_id, status: order.status, status_note: order.status_note,
      customer: { name: order.customer_name, phone: order.phone, address: order.address },
      items: order.items.map((i) => ({ ...i, price: i.price / 100 })), total: order.total / 100,
    },
  });
  insert('deliveries', { id, store_id: order.store_id, body, due_at: now, created_at: now });
}

function post(url, body, signature) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'POST', lookup: publicLookup, signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-helloorder-signature': signature },
    }, (res) => {
      res.resume();
      res.statusCode >= 200 && res.statusCode < 300 ? resolve() : reject(new Error(`HTTP ${res.statusCode}`));
    });
    req.on('error', reject);
    req.end(body);
  });
}

export async function deliverDue(now = Date.now()) {
  const due = all("SELECT * FROM deliveries WHERE status = 'pending' AND due_at <= ? ORDER BY due_at LIMIT 20", now);
  // Push the due time out first, so the next tick does not send the same one again.
  for (const d of due) update('deliveries', d.id, { due_at: now + 60_000 });
  await Promise.all(due.map(async (d) => {
    const store = getStore(d.store_id), attempts = d.attempts + 1;
    try {
      const problem = checkWebhookUrl(store.webhook_url);
      if (problem) throw new Error(problem);
      await post(store.webhook_url, d.body, hmac('sha256', store.signing_secret, d.body, 'hex'));
      update('deliveries', d.id, { status: 'sent', attempts, last_error: null });
    } catch (e) {
      update('deliveries', d.id, {
        attempts, last_error: String(e.message).slice(0, 200),
        status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending', due_at: Date.now() + 15_000 * 4 ** (attempts - 1),
      });
    }
  }));
}
