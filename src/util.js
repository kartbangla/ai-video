import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';

export const newId = (prefix) => `${prefix}_${randomBytes(9).toString('base64url')}`;
export const secret = () => randomBytes(24).toString('base64url');
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const hmac = (algo, key, data, enc) => createHmac(algo, key).update(data).digest(enc);
export function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Per-store change notifications, consumed by the dashboard's event stream. */
export const bus = new EventEmitter();
bus.setMaxListeners(0);
export const notify = (storeId) => bus.emit(storeId);

const BN = '০১২৩৪৫৬৭৮৯';
export const toAscii = (s) => String(s ?? '').replace(/[০-৯]/g, (d) => BN.indexOf(d));
export const bn = (n) => new Intl.NumberFormat('bn-BD', { maximumFractionDigits: 2 }).format(n);
export const bnDigits = (s) => String(s).replace(/\d/g, (d) => BN[d]);
export const taka = (poisha) => `৳${bn(poisha / 100)}`;
export const spokenTaka = (poisha) => `${bn(poisha / 100)} টাকা`;
export const toPoisha = (v) => {
  const n = Number(toAscii(v).replace(/,/g, '').trim() || NaN);
  return Number.isFinite(n) && Math.abs(n) <= 1e9 ? Math.round(n * 100) : null;
};

/** Bangladeshi mobile numbers only: anything else could be a premium-rate number someone else pays for. */
export function normalizePhone(raw) {
  const digits = toAscii(raw).replace(/[^\d]/g, '').replace(/^00/, '');
  const m = /^(?:88)?0?(1[3-9]\d{8})$/.exec(digits);
  return m ? `+880${m[1]}` : null;
}
export const localPhone = (p) => (p?.startsWith('+880') ? `0${p.slice(4)}` : p || '');

export const text = (v, max = 500) =>
  (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/\s+/g, ' ').trim().slice(0, max);
export const clampInt = (v, min, max, fallback) => {
  const n = Math.round(Number(toAscii(v)));
  return v !== '' && v != null && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const DAY = 86_400_000, DHAKA = 6 * 3_600_000; // Bangladesh is UTC+6 all year
export const dayStart = (t = Date.now(), offset = 0) => Math.floor((t + DHAKA) / DAY + offset) * DAY - DHAKA;
const fmt = (o) => new Intl.DateTimeFormat('bn-BD', { timeZone: 'Asia/Dhaka', ...o });
const F = { time: fmt({ hour: 'numeric', minute: '2-digit' }), day: fmt({ day: 'numeric', month: 'short' }), week: fmt({ weekday: 'short' }) };
export const timeOf = (t) => F.time.format(t);
export const dateOf = (t) => F.day.format(t);
export const weekdayOf = (t) => F.week.format(t);
export const whenOf = (t) => (t >= dayStart() ? `আজ ${timeOf(t)}` : `${dateOf(t)}, ${timeOf(t)}`);
