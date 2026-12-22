import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
Object.assign(process.env, { NODE_ENV: 'test', DATABASE_PATH: ':memory:', ANTHROPIC_API_KEY: '', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM_NUMBER: '+15550000000', BASE_URL: 'https://x.test' });
const { app } = await import('../src/server.js');
const { one, all, run, insert, update } = await import('../src/db.js');
const { signUp } = await import('../src/auth.js');
const O = await import('../src/orders.js');
const C = await import('../src/engine/calls.js');
const { normalizePhone, sha256 } = await import('../src/util.js');
const { claudeAgent, setClient } = await import('../src/engine/claude.js');
const { checkWebhookUrl, isPublicAddress, signedHeaders } = await import('../src/engine/webhooks.js');

let server, base, store;
before(async () => {
  const uid = await signUp({ name: 'রনি', email: 'a@b.co', password: 'password1', shop: 'রঙ' });
  store = one('SELECT * FROM stores WHERE user_id = ?', uid);
  run('UPDATE stores SET api_key_hash = ? WHERE id = ?', sha256('ho_k'), store.id);
  server = app.listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());
const input = (o = {}) => O.readOrderInput({ customer: { name: 'নাসরিন', phone: '01712345678', address: 'মিরপুর ১০, ঢাকা' }, items: [{ name: 'শাড়ি', price: 2450, qty: 1, details: 'লাল, সুতি' }], shipping: 80, ...o });
const fresh = () => O.getStore(store.id);
async function ringing(o) {
  const { order } = O.createOrder(fresh(), input(o), 'api');
  await C.dialDue(Date.now() + 100_000);
  return { order, call: one("SELECT * FROM calls WHERE order_id = ? AND status = 'ringing'", order.id) };
}
const status = (order) => O.getOrder(order.id).status;

test('phone numbers', () => {
  assert.equal(normalizePhone('০১৭১২-৩৪৫৬৭৮'), '+8801712345678');
  assert.equal(normalizePhone('+880 1712 345678'), '+8801712345678');
  for (const bad of ['01212345678', '+19005551234', '', '0171234567']) assert.equal(normalizePhone(bad), null);
});

test('call waits for the configured delay', async () => {
  update('stores', store.id, { delay_seconds: 45 });
  const t = Date.now(), { order } = O.createOrder(fresh(), input(), 'api');
  const c = one('SELECT * FROM calls WHERE order_id = ?', order.id);
  assert.ok(Math.abs(c.due_at - t - 45_000) < 1000);
  await C.dialDue(t + 40_000);
  assert.equal(C.getCall(c.id).status, 'queued');
  await C.dialDue(t + 46_000);
  assert.equal(C.getCall(c.id).status, 'ringing');
  C.endCall(c.id, 'no_answer');
});

test('customer confirms after changing the address', async () => {
  const { order, call } = await ringing();
  assert.match((await C.answer(call.id)).text, /শাড়ি.*২,৫৩০ টাকা/);
  assert.match((await C.customerSays(call.id, 'কাপড়টা কেমন?')).text, /লাল, সুতি/);
  await C.customerSays(call.id, 'হ্যাঁ');
  await C.customerSays(call.id, 'না, ভুল আছে');
  await C.customerSays(call.id, 'উত্তরা সেক্টর ৭, ঢাকা');
  assert.equal(status(order), 'calling');
  assert.equal((await C.customerSays(call.id, 'জি')).end, true);
  assert.equal(status(order), 'confirmed');
  assert.match(O.getOrder(order.id).address, /উত্তরা/);
  assert.equal(await C.customerSays(call.id, 'হ্যালো'), null);
});

test('a wrong address is corrected, not taken as a refusal', async () => {
  const { order, call } = await ringing();
  await C.answer(call.id);
  await C.customerSays(call.id, 'না, ঠিকানা ভুল');
  await C.customerSays(call.id, 'উত্তরা সেক্টর ৭, ঢাকা');
  await C.customerSays(call.id, 'জি');
  assert.equal(status(order), 'confirmed');
  assert.match(O.getOrder(order.id).address, /উত্তরা/);
});

test('refusal cancels, "later" calls again', async () => {
  const a = await ringing();
  await C.answer(a.call.id);
  await C.customerSays(a.call.id, 'কনফার্ম করবেন না, লাগবে না');
  await C.customerSays(a.call.id, 'দাম বেশি');
  assert.equal(status(a.order), 'cancelled');
  const b = await ringing();
  await C.answer(b.call.id);
  await C.customerSays(b.call.id, 'এখন ব্যস্ত, পরে কল করেন');
  assert.equal(status(b.order), 'waiting');
  const next = one("SELECT * FROM calls WHERE order_id = ? AND status = 'queued'", b.order.id);
  assert.ok(next.due_at > Date.now() + 29 * 60_000);
});

test('no answer retries, then gives up', async () => {
  update('stores', store.id, { max_attempts: 2, retry_minutes: 1 });
  const { order, call } = await ringing();
  C.sweep(Date.now() + 31_000);
  assert.equal(C.getCall(call.id).status, 'no_answer');
  assert.equal(status(order), 'waiting');
  await C.dialDue(Date.now() + 61_000);
  const second = one("SELECT * FROM calls WHERE order_id = ? AND status = 'ringing'", order.id);
  assert.equal(second.attempt, 2);
  C.endCall(second.id, 'no_answer');
  assert.equal(status(order), 'no_answer');
});

test('a decision made by hand during a call wins', async () => {
  const { order, call } = await ringing();
  await C.answer(call.id);
  O.decideByHand(O.getOrder(order.id), 'cancelled');
  await C.customerSays(call.id, 'হ্যাঁ');
  await C.customerSays(call.id, 'হ্যাঁ');
  assert.equal(status(order), 'cancelled');
});

test('customer phones in and orders', async () => {
  insert('products', { id: 'p1', store_id: store.id, name: 'মধু', price: 60000, info: '৫০০ গ্রাম', created_at: 1 });
  const id = C.startInbound(fresh(), '01811111111', 'test'), orderId = C.getCall(id).order_id;
  await C.answer(id);
  await C.customerSays(id, 'দুইটা মধু লাগবে');
  assert.equal(O.getOrder(orderId).total, 120000);
  await C.customerSays(id, 'না আর কিছু না');
  await C.customerSays(id, 'করিম');
  await C.customerSays(id, 'কলেজ রোড, বগুড়া');
  await C.customerSays(id, 'হ্যাঁ');
  assert.equal(O.getOrder(orderId).status, 'confirmed');
});

test('API: auth, validation, duplicates', async () => {
  const send = (body, key = 'ho_k') => fetch(`${base}/api/v1/orders`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const body = { order_id: 'A1', customer: { name: 'ক', phone: '01712345678', address: 'ঢাকা' }, items: [{ name: 'x', price: 10 }] };
  assert.equal((await send(body, 'wrong')).status, 401);
  assert.equal((await send({ ...body, items: [] })).status, 422);
  const a = await send(body), b = await send(body);
  assert.deepEqual([a.status, b.status], [201, 200]);
  assert.equal((await a.json()).id, (await b.json()).id);
});

test('call requests: one call now, repeats call again, result in the format the site reads', async () => {
  update('stores', store.id, { webhook_url: 'https://shop.example/hook', delay_seconds: 45, max_attempts: 3 });
  const send = (body) => fetch(`${base}/api/v1/integrations/call-requests`, { method: 'POST', headers: { authorization: 'Bearer ho_k', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const body = { external_id: 'KB-1', phone: '01712345678', context: { customer_name: 'রহিমা', order_id: 'KB-1', total: 1330, address: 'মিরপুর', delivery_charge: 80, items: [{ name: 'পাঞ্জাবি', qty: 1, price: 1250, color: 'নীল', details: 'সুতি' }] } };
  const calls = () => all("SELECT c.* FROM calls c JOIN orders o ON o.id = c.order_id WHERE o.external_id = 'KB-1' ORDER BY c.rowid");
  const last = () => JSON.parse(one('SELECT body FROM deliveries ORDER BY rowid DESC LIMIT 1').body);
  assert.equal((await send({ phone: '01712345678' })).status, 422);
  assert.equal((await send(body)).status, 201);
  assert.equal((await send(body)).status, 200);
  assert.equal(calls().length, 1);
  await C.dialDue();
  C.endCall(calls()[0].id, 'no_answer');
  assert.equal(calls().length, 1); // the site retries, not us
  assert.deepEqual([last().order_id, last().status], ['KB-1', 'no_answer']);
  // The site's own retry sends no items; the saved order is used.
  assert.equal((await send({ ...body, context: { ...body.context, address: '', items: [] } })).status, 200);
  await C.dialDue();
  const second = calls()[1];
  assert.match((await C.answer(second.id)).text, /পাঞ্জাবি.*১,৩৩০ টাকা/);
  await C.customerSays(second.id, 'হ্যাঁ');
  await C.customerSays(second.id, 'জি');
  assert.equal(last().status, 'confirmed');
  assert.match(last().transcript, /^AI: .*\nCustomer: হ্যাঁ/);
  const h = signedHeaders('s', '{}', 5000);
  assert.equal(h['x-signature'], createHmac('sha256', 's').update('5.{}').digest('hex'));
  update('stores', store.id, { webhook_url: '' });
});

test('WooCommerce: signature, ping, order', async () => {
  const url = `${base}/hooks/woocommerce/${store.id}`;
  const body = JSON.stringify({ id: 77, total: '1080.00', billing: { first_name: 'রহিম', phone: '01912345678', address_1: 'কলেজ রোড', city: 'বগুড়া' }, line_items: [{ name: 'পাঞ্জাবি', quantity: 2, total: '1000.00', price: 500, meta_data: [{ key: 'size', display_key: 'সাইজ', display_value: 'L' }] }] });
  const sig = createHmac('sha256', store.signing_secret).update(body).digest('base64');
  const h = { 'content-type': 'application/json', 'x-wc-webhook-topic': 'order.created' };
  assert.equal((await fetch(url, { method: 'POST', headers: { ...h, 'x-wc-webhook-signature': 'bad' }, body })).status, 401);
  assert.equal((await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'webhook_id=5' })).status, 200);
  assert.equal((await fetch(url, { method: 'POST', headers: { ...h, 'x-wc-webhook-signature': sig }, body })).status, 201);
  const o = one("SELECT * FROM orders WHERE external_id = '77'");
  assert.equal(o.total, 108000);
  assert.match(o.items, /সাইজ: L/);
});

test('Twilio requests need a valid signature', async () => {
  const path = '/voice/twilio/inbound', params = { From: '+8801712345678', To: '+15550000000' };
  const sig = createHmac('sha1', 'tok').update(`https://x.test${path}From${params.From}To${params.To}`).digest('base64');
  const send = (s) => fetch(base + path, { method: 'POST', headers: { 'x-twilio-signature': s }, body: new URLSearchParams(params) });
  assert.equal((await send('bad')).status, 403);
  assert.match(await (await send(sig)).text(), /<Hangup\/>/);
});

test('live calls stay off for a shop that is not approved', async () => {
  update('stores', store.id, { call_mode: 'live' });
  const { order } = O.createOrder(fresh(), input(), 'api');
  await C.dialDue(Date.now() + 100_000);
  assert.equal(status(order), 'review');
  update('stores', store.id, { call_mode: 'test' });
});

test('pages need a login, refuse other sites, and hide other shops', async () => {
  assert.equal((await fetch(`${base}/app`, { redirect: 'manual' })).status, 302);
  const login = (origin) => fetch(`${base}/login`, { method: 'POST', redirect: 'manual', headers: { origin }, body: new URLSearchParams({ email: 'a@b.co', password: 'password1' }) });
  assert.equal((await login('https://evil.test')).status, 403);
  const ok = await login(base), cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal(ok.status, 303);
  O.createOrder(fresh(), input({ customer: { name: '<script>x</script>', phone: '01712345678', address: 'ঢ' } }), 'api');
  for (const p of ['/app', '/app/orders', '/app/calls', '/app/products', '/app/connect', '/app/settings', '/app/orders/new']) {
    const r = await fetch(base + p, { headers: { cookie } }), t = await r.text();
    assert.equal(r.status, 200, p);
    assert.ok(!t.includes('<script>x'), p);
  }
  const other = one('SELECT id FROM stores WHERE user_id = ?', await signUp({ name: 'x', email: 'c@d.co', password: 'password1', shop: 'y' }));
  const { order } = O.createOrder(O.getStore(other.id), input(), 'api');
  assert.equal((await fetch(`${base}/app/orders/${order.id}`, { headers: { cookie } })).status, 404);
});

test('result links cannot point inside the network', () => {
  for (const u of ['http://a.com', 'https://127.0.0.1/', 'https://[::1]/', 'https://169.254.169.254/', 'https://[::ffff:10.0.0.1]/']) assert.ok(checkWebhookUrl(u), u);
  assert.equal(checkWebhookUrl('https://shop.com/x'), null);
  assert.ok(isPublicAddress('8.8.8.8') && !isPublicAddress('10.1.1.1'));
});

test('Claude agent: tool loop, unknown item refused, history only grows', async () => {
  const { order } = O.createOrder(fresh(), input(), 'api'), sent = [];
  const turns = [
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: '1', name: 'update_items', input: { items: [{ name: 'সোনা', qty: 1 }] } }] },
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: '2', name: 'update_items', input: { items: [{ name: 'শাড়ি', qty: 2 }] } }, { type: 'tool_use', id: '3', name: 'confirm_order', input: {} }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ধন্যবাদ।' }] },
  ];
  setClient({ beta: { messages: { create: async (p) => { sent.push(structuredClone(p.messages)); return turns.shift(); } } } });
  const state = claudeAgent.start({ store: fresh(), order: O.getOrder(order.id), inbound: false, greeting: 'হ্যালো' });
  const r = await claudeAgent.reply({ state, orderId: order.id, said: 'দুইটা দেন' });
  assert.deepEqual(r, { text: 'ধন্যবাদ।', outcome: { type: 'confirmed' } });
  assert.equal(O.getOrder(order.id).total, 498000);
  assert.equal(sent[1].at(-1).content[0].is_error, true);
  sent.slice(1).forEach((m, i) => assert.deepEqual(m.slice(0, sent[i].length), sent[i]));
});
