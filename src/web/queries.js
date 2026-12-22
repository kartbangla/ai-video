import { one, all } from '../db.js';
import { dayStart } from '../util.js';
import { parseOrders } from '../orders.js';

export const queuedCall = (orderId) => one("SELECT * FROM calls WHERE order_id = ? AND status = 'queued' ORDER BY due_at LIMIT 1", orderId);

const COUNTS = `COUNT(*) AS total, COALESCE(SUM(status = 'confirmed'), 0) AS confirmed, COALESCE(SUM(status = 'cancelled'), 0) AS cancelled,
  COALESCE(SUM(status IN ('no_answer','review')), 0) AS open`;

export function overview(storeId) {
  const today = dayStart(), week = dayStart(Date.now(), -6);
  const count = (from, to) => one(`SELECT ${COUNTS} FROM orders WHERE store_id = ? AND created_at >= ? AND created_at < ?`, storeId, from, to);
  return {
    today: count(today, today + 86_400_000),
    week: count(week, today + 86_400_000),
    attention: one("SELECT COUNT(*) AS n FROM orders WHERE store_id = ? AND status IN ('no_answer','review')", storeId).n,
    days: Array.from({ length: 7 }, (_, i) => { const at = week + i * 86_400_000; return { at, ...count(at, at + 86_400_000) }; }),
    lane: all(`SELECT c.id, c.status, c.due_at, c.dialed_at, c.answered_at, c.attempt, c.direction, o.id AS order_id, o.number, o.customer_name, o.phone, o.total,
      (SELECT text FROM messages WHERE call_id = c.id ORDER BY id DESC LIMIT 1) AS last
      FROM calls c JOIN orders o ON o.id = c.order_id WHERE c.store_id = ? AND c.status IN ('queued','ringing','active')
      ORDER BY c.status = 'queued', c.due_at LIMIT 8`, storeId),
    recent: listOrders(storeId, { limit: 8 }),
  };
}

export function listOrders(storeId, { status = '', q = '', limit = 50, offset = 0 } = {}) {
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  return parseOrders(all(`SELECT * FROM orders WHERE store_id = ? AND (? = '' OR status = ? OR (? = 'attention' AND status IN ('no_answer','review')))
    AND (? = '' OR customer_name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' OR external_id = ? OR CAST(number AS TEXT) = ?)
    ORDER BY created_at DESC, number DESC LIMIT ? OFFSET ?`, storeId, status, status, status, q, like, like, q, q, limit, offset));
}
export const statusCounts = (storeId) => Object.fromEntries(all('SELECT status, COUNT(*) AS n FROM orders WHERE store_id = ? GROUP BY status', storeId).map((r) => [r.status, r.n]));

export const listCalls = (storeId, limit, offset) => all(`SELECT c.*, o.number, o.customer_name, o.phone,
  (SELECT text FROM messages WHERE call_id = c.id AND role = 'customer' ORDER BY id DESC LIMIT 1) AS last
  FROM calls c JOIN orders o ON o.id = c.order_id WHERE c.store_id = ? AND c.dialed_at IS NOT NULL ORDER BY c.dialed_at DESC LIMIT ? OFFSET ?`, storeId, limit, offset);
