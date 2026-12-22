import { randomBytes, scrypt as scryptCb } from 'node:crypto';
import { promisify } from 'node:util';
import { one, all, run, insert, transaction } from './db.js';
import { config } from './config.js';
import { newId, secret, sha256, safeEqual } from './util.js';

const scrypt = promisify(scryptCb);
const COOKIE = 'ho_session', AGE = 30 * 86_400_000;

async function hash(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}
const DUMMY = await hash('x');

export const createStore = (userId, name) => insert('stores', { id: newId('st'), user_id: userId, name, signing_secret: secret(), created_at: Date.now() });

export async function signUp({ name, email, password, shop }) {
  const pw = await hash(password), id = newId('usr');
  return transaction(() => {
    if (one('SELECT 1 FROM users WHERE email = ?', email)) return null;
    insert('users', { id, name, email, password: pw, created_at: Date.now() });
    createStore(id, shop);
    return id;
  });
}
export async function checkPassword(email, password) {
  const u = one('SELECT id, password FROM users WHERE email = ?', email);
  const stored = u?.password ?? DUMMY; // same work either way, so timing does not reveal who has an account
  const ok = safeEqual(await hash(password, stored.split(':')[0]), stored);
  return u && ok ? u.id : null;
}

export function startSession(res, userId) {
  const token = secret();
  insert('sessions', { token_hash: sha256(token), user_id: userId, expires_at: Date.now() + AGE });
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.baseUrl.startsWith('https:'), maxAge: AGE });
}
const tokenOf = (req) => new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? '')?.[1];
export function endSession(req, res) {
  const t = tokenOf(req);
  if (t) run('DELETE FROM sessions WHERE token_hash = ?', sha256(t));
  res.clearCookie(COOKIE);
}
export function currentUser(req) {
  const t = tokenOf(req);
  return t && one('SELECT u.id, u.name, u.email, s.store_id, s.token_hash FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?', sha256(t), Date.now());
}

export function requireUser(req, res, next) {
  const user = currentUser(req);
  if (!user) return req.method === 'GET' && req.accepts('html') ? res.redirect('/login') : res.status(401).json({ error: 'login required' });
  req.user = user;
  req.stores = all('SELECT * FROM stores WHERE user_id = ? ORDER BY created_at', user.id);
  req.store = req.stores.find((s) => s.id === user.store_id) ?? req.stores[0];
  next();
}

/** Browsers send Origin on every POST; one from another site is refused. */
export function sameOrigin(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const site = req.get('sec-fetch-site'), origin = req.get('origin');
  const ok = site ? site === 'same-origin' : origin && (origin === config.baseUrl || origin === `${req.protocol}://${req.get('host')}`);
  return ok ? next() : res.status(403).send('অনুরোধটি অন্য সাইট থেকে এসেছে');
}

export function rateLimit(max, windowMs, keyOf = (req) => req.ip) {
  const hits = new Map();
  setInterval(() => hits.clear(), windowMs).unref();
  return (req, res, next) => {
    const k = keyOf(req), n = (hits.get(k) ?? 0) + 1;
    hits.set(k, n);
    return n > max ? res.status(429).json({ error: 'অনেকবার চেষ্টা হয়েছে, একটু পরে আবার করুন' }) : next();
  };
}
