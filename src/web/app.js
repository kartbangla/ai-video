import { Router } from 'express';
import { html } from './html.js';
import { appPage, badge } from './layout.js';
import { overview, listOrders, statusCounts, listCalls, queuedCall } from './queries.js';
import { config, aiReady, twilioReady } from '../config.js';
import { one, all, run, insert, update } from '../db.js';
import { requireUser, sameOrigin, createStore } from '../auth.js';
import { STATUS, InputError, callNow, createOrder, decideByHand, getOrder, getProducts, getStoreOrder, itemsText, readOrderInput, readSettings } from '../orders.js';
import { answer, customerSays, endCall, getCall, getMessages, startInbound } from '../engine/calls.js';
import { checkWebhookUrl } from '../engine/webhooks.js';
import { bn, bnDigits, bus, clampInt, dateOf, localPhone, newId, normalizePhone, secret, sha256, taka, text, timeOf, toPoisha, weekdayOf, whenOf } from '../util.js';

export const appRoutes = Router();
appRoutes.use('/app', requireUser, sameOrigin);

const phoneText = (p) => bnDigits(localPhone(p)) || 'নম্বর নেই';
const CALL_STATUS = { queued: 'অপেক্ষায়', ringing: 'রিং হচ্ছে', active: 'কথা চলছে', completed: 'কথা হয়েছে', no_answer: 'ধরেনি', failed: 'কল যায়নি', skipped: 'বাদ দেওয়া' };
const OUTCOME = { confirmed: 'কনফার্ম', cancelled: 'বাতিল', review: 'দেখা দরকার', callback: 'পরে কল' };
const testButton = html`<a class="btn" href="/app/orders/new">টেস্ট অর্ডার দিন</a>`;
const duration = (c) => (c.answered_at && c.ended_at ? `${bn(Math.floor((c.ended_at - c.answered_at) / 60000))}:${bnDigits(String(Math.floor((c.ended_at - c.answered_at) / 1000) % 60).padStart(2, '0'))}` : '');

const orderTable = (orders) => html`<div class="scroll"><table class="list orders"><thead><tr><th>অর্ডার</th><th>কাস্টমার</th><th>পণ্য</th><th class="num">মোট</th><th>অবস্থা</th><th>সময়</th></tr></thead><tbody>
${orders.map((o) => html`<tr><td><a class="row" href="/app/orders/${o.id}">#${bnDigits(o.number)}</a></td><td>${o.customer_name || 'নাম জানা যায়নি'}<small>${phoneText(o.phone)}</small></td>
<td class="clip">${itemsText(o.items) || 'এখনো কিছু নেই'}</td><td class="num sum">${taka(o.total)}</td><td class="st">${badge(o.status)}</td><td class="quiet">${whenOf(o.created_at)}</td></tr>`)}</tbody></table></div>`;

const SERIES = [['confirmed', 'কনফার্ম'], ['cancelled', 'বাতিল'], ['open', 'ধরেনি বা দেখা দরকার']];
function chart(days) {
  const max = Math.max(4, ...days.map((d) => d.confirmed + d.cancelled + d.open));
  return html`<div class="chart" role="img" aria-label="গত ৭ দিনের অর্ডারের ফলাফল, নিচে টেবিলে আছে">${days.map((d) => html`<div class="day" tabindex="0"><div class="bar">
${SERIES.filter(([k]) => d[k]).map(([k]) => html`<i class="s-${k}" style="height:${(d[k] / max) * 100}%"></i>`)}</div><span>${weekdayOf(d.at)}</span>
<div class="tip"><b>${dateOf(d.at)}</b>${SERIES.map(([k, l]) => html`<div><i class="s-${k}"></i>${l}<b>${bn(d[k])}</b></div>`)}</div></div>`)}</div>
<ul class="legend">${SERIES.map(([k, l]) => html`<li><i class="s-${k}"></i>${l}</li>`)}</ul>
<details class="as-table"><summary>টেবিলে দেখুন</summary><table><thead><tr><th>দিন</th>${SERIES.map(([, l]) => html`<th class="num">${l}</th>`)}</tr></thead><tbody>${days.map((d) => html`<tr><td>${dateOf(d.at)}</td>${SERIES.map(([k]) => html`<td class="num">${bn(d[k])}</td>`)}</tr>`)}</tbody></table></details>`;
}

appRoutes.get('/app', (req, res) => {
  const v = overview(req.store.id), decided = v.week.confirmed + v.week.cancelled;
  const lane = v.lane.map((c) => html`<li class="${c.status}"><a href="/app/orders/${c.order_id}"><span class="clock">${c.status === 'queued'
    ? html`<b data-until="${c.due_at}">…</b><small>কল যাবে</small>` : html`<b data-since="${c.answered_at ?? c.dialed_at}">…</b><small>${CALL_STATUS[c.status]}</small>`}</span>
<span class="who-line"><b>${c.customer_name || phoneText(c.phone)}</b><small>#${bnDigits(c.number)} · ${taka(c.total)}${c.attempt > 1 && ` · ${bn(c.attempt)} নম্বর চেষ্টা`}</small></span>
<span class="last">${c.last ?? (c.status === 'ringing' ? 'ফোন ধরার অপেক্ষায়' : '')}</span></a></li>`);
  res.send(appPage(req, {
    title: 'সারাংশ', actions: testButton,
    body: html`<section class="lane"><h2>এখন যা চলছে</h2>${lane.length ? html`<ol>${lane}</ol>` : html`<p class="empty">এই মুহূর্তে কোনো কল নেই। অর্ডার এলে ${bn(req.store.delay_seconds)} সেকেন্ড পরে কল যাবে, আর এখানেই দেখা যাবে।</p>`}</section>
<section class="figures"><div><span>আজকের অর্ডার</span><b>${bn(v.today.total)}</b><small>${bn(v.today.confirmed)}টি কনফার্ম</small></div>
<div><span>কনফার্মের হার, ৭ দিন</span><b>${decided ? `${bn(Math.round((v.week.confirmed / decided) * 100))}%` : '—'}</b><small>${decided ? `${bn(decided)}টি সিদ্ধান্ত হওয়া অর্ডারে` : 'এখনো কোনো সিদ্ধান্ত হয়নি'}</small></div>
<div class="${v.attention ? 'warn' : ''}"><span>আপনার দেখা দরকার</span><b>${bn(v.attention)}</b><small>${v.attention ? html`<a href="/app/orders?status=attention">অর্ডারগুলো দেখুন</a>` : 'সব ঠিক আছে'}</small></div></section>
<div class="split"><section class="sheet"><h2>গত ৭ দিন</h2>${chart(v.days)}</section>
<section class="sheet grow"><h2>সাম্প্রতিক অর্ডার <a href="/app/orders">সব দেখুন</a></h2>${v.recent.length ? orderTable(v.recent)
    : html`<div class="empty"><p>এখনো কোনো অর্ডার নেই। একটা টেস্ট অর্ডার দিয়ে পুরো কলটা নিজেই শুনে দেখুন।</p>${testButton}</div>`}</section></div>`,
  }));
});

appRoutes.get('/app/orders', (req, res) => {
  const FILTERS = { attention: 'আপনার দেখা দরকার', ...STATUS };
  const status = FILTERS[req.query.status] ? req.query.status : '', q = text(req.query.q, 80), pageNo = clampInt(req.query.page, 1, 10_000, 1);
  const search = normalizePhone(q) ?? q.replace(/^#/, '').replace(/[০-৯]/g, (d) => '০১২৩৪৫৬৭৮৯'.indexOf(d));
  const rows = listOrders(req.store.id, { status, q: search, limit: 51, offset: (pageNo - 1) * 50 }), counts = statusCounts(req.store.id);
  counts.attention = (counts.no_answer ?? 0) + (counts.review ?? 0);
  const link = (o) => `/app/orders?${new URLSearchParams(Object.entries({ status, q, ...o }).filter(([, x]) => x))}`;
  res.send(appPage(req, {
    title: 'অর্ডার', actions: testButton,
    body: html`<div class="filters"><nav aria-label="অবস্থা">${[['', 'সব'], ...Object.entries(FILTERS)].filter(([k]) => !k || k === status || counts[k]).map(([k, l]) => html`<a href="${link({ status: k })}" ${k === status && html`aria-current="true"`}>${l}${counts[k] && html` <b>${bn(counts[k])}</b>`}</a>`)}</nav>
<form><input type="hidden" name="status" value="${status}"><input type="search" name="q" value="${q}" placeholder="নাম, ফোন বা অর্ডার নম্বর" aria-label="অর্ডার খুঁজুন"></form></div>
<section class="sheet">${rows.length ? orderTable(rows.slice(0, 50)) : html`<p class="empty">এমন কোনো অর্ডার নেই।</p>`}</section>
<nav class="pager">${pageNo > 1 && html`<a href="${link({ page: pageNo - 1 })}">আগের পাতা</a>`}${rows.length > 50 && html`<a href="${link({ page: pageNo + 1 })}">পরের পাতা</a>`}</nav>`,
  }));
});

const newOrder = (req, error, v = {}) => appPage(req, {
  title: 'টেস্ট অর্ডার',
  body: html`<div class="split"><div class="grow"><form method="post" action="/app/orders" class="sheet form" id="order-form">${error && html`<p class="error" role="alert">${error}</p>`}
<p class="hint">${req.store.call_mode === 'live' ? html`<b>আসল কল চালু আছে।</b> নিচের নম্বরে সত্যিই ফোন যাবে।` : `সেভ করার ${bn(req.store.delay_seconds)} সেকেন্ড পরে এই স্ক্রিনেই ফোন বাজবে। আপনি কাস্টমার সেজে কথা বলবেন।`}</p>
<div class="two"><label>কাস্টমারের নাম<input name="name" required maxlength="120" value="${v.name ?? 'নাসরিন আক্তার'}"></label><label>মোবাইল নম্বর<input name="phone" required maxlength="20" inputmode="tel" value="${v.phone ?? '01712345678'}"></label></div>
<label>ঠিকানা<input name="address" maxlength="400" value="${v.address ?? 'বাসা ১২, রোড ৪, মিরপুর ১০, ঢাকা'}"></label>
<div class="three"><label>পণ্য<input name="item" required maxlength="200" list="products" value="${v.item ?? 'জামদানি শাড়ি'}"></label><label>দাম (টাকা)<input name="price" required inputmode="decimal" value="${v.price ?? '2450'}"></label><label>পরিমাণ<input name="qty" type="number" min="1" max="100" required value="${v.qty ?? 1}"></label></div>
<datalist id="products">${getProducts(req.store.id).map((p) => html`<option value="${p.name}">`)}</datalist>
<label>ডেলিভারি চার্জ (টাকা)<input name="shipping" inputmode="decimal" value="${v.shipping ?? '80'}"></label><button class="btn big">অর্ডার দিন</button></form>
${req.store.call_mode === 'test' && html`<form method="post" action="/app/phone/inbound" class="sheet aside"><div><b>কাস্টমার নিজে ফোন করলে কী হয়?</b><p>দোকানে ফোন করে নতুন অর্ডার দেওয়ার কলটা পরীক্ষা করুন।</p></div><button class="btn ghost">দোকানে ফোন করুন</button></form>`}</div>
<aside class="slip-card preview" id="memo" aria-hidden="true"><div class="slip-top"><b>${req.store.name}</b><span>ক্যাশ মেমো</span></div><dl><dt>নাম</dt><dd data-m="name"></dd><dt>ফোন</dt><dd data-m="phone"></dd><dt>ঠিকানা</dt><dd data-m="address"></dd></dl>
<table><tr><td data-m="item"></td><td data-m="qty"></td><td data-m="line"></td></tr><tr><td>ডেলিভারি</td><td></td><td data-m="shipping"></td></tr><tr class="sum"><td>মোট</td><td></td><td data-m="total"></td></tr></table></aside></div>`,
});
appRoutes.get('/app/orders/new', (req, res) => res.send(newOrder(req)));
appRoutes.post('/app/orders', (req, res) => {
  const b = req.body ?? {};
  if (!normalizePhone(b.phone)) return res.status(422).send(newOrder(req, 'সঠিক বাংলাদেশি মোবাইল নম্বর দিন, যেমন ০১৭১২৩৪৫৬৭৮', b));
  try {
    createOrder(req.store, readOrderInput({ customer: b, items: [{ name: b.item, price: b.price, qty: Number(b.qty) }], shipping: b.shipping || 0 }), 'manual');
  } catch (e) {
    if (e instanceof InputError) return res.status(422).send(newOrder(req, e.message, b));
    throw e;
  }
  return res.redirect(303, '/app?ok=order');
});

const transcript = (c) => html`<article class="call"><header><b>${c.direction === 'inbound' ? 'কাস্টমার ফোন করেছেন' : `${bn(c.attempt)} নম্বর কল`}</b><span>${whenOf(c.dialed_at ?? c.due_at)}</span><span>${CALL_STATUS[c.status]}${duration(c) && `, ${duration(c)}`}</span>
${c.outcome && html`<span class="mini ${{ cancelled: 'no', review: 'wait', callback: 'dim' }[c.outcome] ?? ''}">${OUTCOME[c.outcome]}</span>`}${c.engine === 'script' && html`<span class="mini dim">তৈরি সংলাপ</span>`}</header>
<ol class="lines">${getMessages(c.id).map((m) => html`<li class="${m.role}"><small>${m.role === 'agent' ? 'এআই' : 'কাস্টমার'} · ${timeOf(m.at)}</small>${m.text}</li>`)}</ol></article>`;

appRoutes.param('order', (req, res, next, id) => {
  req.order = getStoreOrder(req.store.id, id);
  return req.order ? next() : res.status(404).send(appPage(req, { title: 'পাওয়া যায়নি', body: html`<p class="empty">এই অর্ডারটি নেই। <a href="/app/orders">সব অর্ডার</a></p>` }));
});
appRoutes.get('/app/orders/:order', (req, res) => {
  const o = req.order, calls = all('SELECT * FROM calls WHERE order_id = ? ORDER BY created_at DESC', o.id), next = queuedCall(o.id);
  const act = (what, label, cls = 'ghost') => html`<form method="post" action="/app/orders/${o.id}/${what}"><button class="btn ${cls}">${label}</button></form>`;
  const busy = o.status === 'calling';
  res.send(appPage(req, {
    title: `অর্ডার #${bnDigits(o.number)}`,
    actions: html`${!busy && act('call', 'এখনই কল করুন')}${o.status !== 'cancelled' && act('cancel', 'বাতিল')}${o.status !== 'confirmed' && act('confirm', 'কনফার্ম', '')}`,
    body: html`<div class="split order"><section class="slip-card" data-status="${o.status}"><div class="slip-top"><b>${req.store.name}</b><span>নং ${bnDigits(o.number)}</span></div>
<dl><dt>নাম</dt><dd>${o.customer_name || '—'}</dd><dt>ফোন</dt><dd><a href="tel:${o.phone}">${phoneText(o.phone)}</a></dd><dt>ঠিকানা</dt><dd>${o.address || '—'}</dd>${o.note && html`<dt>নোট</dt><dd>${o.note}</dd>`}</dl>
<table>${o.items.map((i) => html`<tr><td>${i.name}${i.details && html`<small>${i.details}</small>`}</td><td>${bn(i.qty)}</td><td>${bn((i.price * i.qty) / 100)}</td></tr>`)}${o.adjustment !== 0 && html`<tr><td>ডেলিভারি ও অন্যান্য</td><td></td><td>${bn(o.adjustment / 100)}</td></tr>`}<tr class="sum"><td>মোট</td><td></td><td>${taka(o.total)}</td></tr></table>
${o.status === 'confirmed' && html`<span class="stamp">কনফার্ম</span>`}${o.status === 'cancelled' && html`<span class="stamp no">বাতিল</span>`}</section>
<section class="grow talk-col"><div class="state">${badge(o.status)}<span>${o.status_note}</span>${next && html`<span>পরের কল <b data-until="${next.due_at}">…</b></span>`}</div>
${calls.filter((c) => c.dialed_at).map(transcript)}${!calls.some((c) => c.dialed_at) && html`<p class="empty sheet">কল হলে পুরো কথোপকথন এখানে লেখা থাকবে।</p>`}</section></div>`,
  }));
});
appRoutes.post('/app/orders/:order/call', (req, res) => {
  const problem = callNow(req.store, req.order);
  return problem ? res.status(409).send(appPage(req, { title: 'কল করা যায়নি', body: html`<p class="error">${problem}</p><a href="/app/orders/${req.order.id}">অর্ডারে ফিরুন</a>` })) : res.redirect(303, `/app/orders/${req.order.id}?ok=call`);
});
for (const [path, status] of [['confirm', 'confirmed'], ['cancel', 'cancelled']]) {
  appRoutes.post(`/app/orders/:order/${path}`, (req, res) => { decideByHand(req.order, status); res.redirect(303, `/app/orders/${req.order.id}?ok=saved`); });
}

appRoutes.get('/app/calls', (req, res) => {
  const p = clampInt(req.query.page, 1, 10_000, 1), rows = listCalls(req.store.id, 51, (p - 1) * 50);
  res.send(appPage(req, {
    title: 'কথোপকথন', actions: testButton,
    body: html`<section class="sheet">${rows.length ? html`<ul class="talks">${rows.slice(0, 50).map((c) => html`<li><a href="/app/orders/${c.order_id}"><span><b>${c.customer_name || phoneText(c.phone)}</b><small>#${bnDigits(c.number)} · ${whenOf(c.dialed_at)}</small></span>
${c.last ? html`<q>${c.last}</q>` : html`<span class="quiet none">কোনো কথা হয়নি</span>`}<span class="end"><span class="mini ${{ cancelled: 'no', review: 'wait', callback: 'dim' }[c.outcome] ?? (c.outcome ? '' : 'dim')}">${OUTCOME[c.outcome] ?? CALL_STATUS[c.status]}</span><small>${duration(c)}</small></span></a></li>`)}</ul>`
    : html`<p class="empty">এখনো কোনো কল হয়নি। প্রথম কলের কথোপকথন এখানে জমা হবে।</p>`}</section><nav class="pager">${p > 1 && html`<a href="?page=${p - 1}">আগের পাতা</a>`}${rows.length > 50 && html`<a href="?page=${p + 1}">পরের পাতা</a>`}</nav>`,
  }));
});

const productsPage = (req, error, v = {}) => appPage(req, {
  title: 'পণ্য',
  body: html`<p class="lead">কাস্টমার পণ্য নিয়ে প্রশ্ন করলে বা কলে নতুন কিছু যোগ করতে চাইলে এআই এই তালিকা দেখে উত্তর দেয়।</p>
<form method="post" class="sheet form products-form">${error && html`<p class="error" role="alert">${error}</p>`}<label>নাম<input name="name" required maxlength="200" value="${v.name}"></label><label>দাম (টাকা)<input name="price" required inputmode="decimal" value="${v.price}"></label>
<label>বিবরণ<input name="info" maxlength="500" placeholder="রং, সাইজ, স্টক" value="${v.info}"></label><button class="btn">যোগ করুন</button></form>
<section class="sheet">${req.products.length ? html`<div class="scroll"><table class="list"><thead><tr><th>নাম</th><th>বিবরণ</th><th class="num">দাম</th><th></th></tr></thead><tbody>${req.products.map((p) => html`<tr><td><b>${p.name}</b></td><td>${p.info}</td><td class="num">${taka(p.price)}</td>
<td class="num"><form method="post" action="/app/products/${p.id}/delete"><button class="link" aria-label="${p.name} মুছুন">মুছুন</button></form></td></tr>`)}</tbody></table></div>` : html`<p class="empty">এখনো কোনো পণ্য যোগ করা হয়নি।</p>`}</section>`,
});
const withProducts = (req, res, next) => { req.products = getProducts(req.store.id); next(); };
appRoutes.get('/app/products', withProducts, (req, res) => res.send(productsPage(req)));
appRoutes.post('/app/products', withProducts, (req, res) => {
  const b = req.body ?? {}, name = text(b.name, 200), price = toPoisha(b.price);
  if (!name || price === null || price < 0) return res.status(422).send(productsPage(req, 'নাম আর সঠিক দাম দিন', b));
  if (req.products.length >= 200) return res.status(422).send(productsPage(req, 'সর্বোচ্চ ২০০টি পণ্য রাখা যায়', b));
  insert('products', { id: newId('prd'), store_id: req.store.id, name, price, info: text(b.info, 500), created_at: Date.now() });
  return res.redirect(303, '/app/products?ok=saved');
});
appRoutes.post('/app/products/:id/delete', (req, res) => {
  run('DELETE FROM products WHERE id = ? AND store_id = ?', req.params.id, req.store.id);
  res.redirect(303, '/app/products?ok=deleted');
});

const copy = (label, value) => html`<div class="copy"><span>${label}</span><code>${value}</code><button type="button" class="btn ghost" data-copy="${value}">কপি</button></div>`;
function connectPage(req, { newKey, error } = {}) {
  const s = req.store, last = one('SELECT * FROM deliveries WHERE store_id = ? ORDER BY created_at DESC LIMIT 1', s.id);
  const sample = `curl -X POST ${config.baseUrl}/api/v1/orders \\
  -H "Authorization: Bearer ${newKey ?? 'API_KEY'}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "order_id": "1042",
    "customer": { "name": "নাসরিন", "phone": "01712345678", "address": "মিরপুর ১০, ঢাকা" },
    "items": [{ "name": "জামদানি শাড়ি", "price": 2450, "qty": 1, "details": "সুতি, লাল" }],
    "shipping": 80
  }'`;
  return appPage(req, {
    title: 'সংযোগ',
    body: html`<section class="sheet"><h2>WooCommerce</h2><ol class="steps"><li>WordPress-এ <b>WooCommerce → Settings → Advanced → Webhooks → Add webhook</b> খুলুন।</li><li>Status: <b>Active</b>, Topic: <b>Order created</b> বেছে নিন।</li><li>নিচের দুটো কপি করে Delivery URL আর Secret ঘরে বসিয়ে সেভ করুন।</li></ol>
${copy('Delivery URL', `${config.baseUrl}/hooks/woocommerce/${s.id}`)}${copy('Secret', s.signing_secret)}
<p class="hint">WooCommerce ওয়েবহুক পাঠায় পেছনের সারি থেকে, তাই অর্ডার এখানে পৌঁছাতে কিছুটা দেরি হতে পারে। আপনার ঠিক করা সেকেন্ড গোনা শুরু হয় অর্ডার এখানে পৌঁছানোর পরে।</p></section>
<section class="sheet"><h2>নিজের ওয়েবসাইট (API)</h2>${newKey ? html`<p class="flash">নতুন key তৈরি হয়েছে। এটা আর দেখানো হবে না, এখনই কপি করে রাখুন।</p>${copy('API key', newKey)}`
    : html`<p>${s.api_key_hint ? `এখনকার key শেষ হয়েছে "${s.api_key_hint}" দিয়ে। নতুন key বানালে পুরোনোটা সঙ্গে সঙ্গে বন্ধ হয়ে যাবে।` : 'এখনো কোনো API key বানানো হয়নি।'}</p>`}
<form method="post" action="/app/connect/key"><button class="btn ${newKey || s.api_key_hint ? 'ghost' : ''}">নতুন API key বানান</button></form><pre><code>${sample}</code></pre>
<p class="hint">এই অনুরোধ আপনার সার্ভার থেকে পাঠাবেন, ব্রাউজার থেকে নয়। তা না হলে key সবাই দেখতে পাবে।</p></section>
<section class="sheet"><h2>ফলাফল আপনার সাইটে ফেরত নিন</h2><form method="post" action="/app/connect/webhook" class="form">${error && html`<p class="error" role="alert">${error}</p>`}<label>আপনার লিংক<input name="webhook_url" type="url" maxlength="500" placeholder="https://apnar-dokan.com/order-status" value="${s.webhook_url}"></label><button class="btn">সেভ করুন</button></form>
<p class="hint">অর্ডার কনফার্ম, বাতিল, "ধরেনি" বা "দেখা দরকার" হলে এই লিংকে JSON যাবে। <code>X-HelloOrder-Signature</code> হেডারে থাকে body-র HMAC-SHA256 (hex), key হলো ওপরের Secret।</p><p class="hint">সাইট নিজেই দেরি, সময়সীমা আর পুনরায় চেষ্টা সামলালে <code>${config.baseUrl}/api/v1/integrations/call-requests</code> ঠিকানায় অনুরোধ পাঠান। তখন কল সঙ্গে সঙ্গে যায়, একবারই।</p>
${last && html`<p class="hint">শেষ পাঠানো: ${whenOf(last.created_at)}, ${{ sent: 'পৌঁছেছে', pending: 'আবার চেষ্টা হবে', failed: 'পৌঁছায়নি' }[last.status]}${last.last_error && ` (${last.last_error})`}</p>`}</section>`,
  });
}
appRoutes.get('/app/connect', (req, res) => res.send(connectPage(req)));
appRoutes.post('/app/connect/key', (req, res) => {
  const key = `ho_${secret()}`;
  update('stores', req.store.id, { api_key_hash: sha256(key), api_key_hint: key.slice(-4) });
  res.set('cache-control', 'no-store').send(connectPage(req, { newKey: key }));
});
appRoutes.post('/app/connect/webhook', (req, res) => {
  const url = text(req.body?.webhook_url, 500), error = url && checkWebhookUrl(url);
  if (error) return res.status(422).send(connectPage(req, { error }));
  update('stores', req.store.id, { webhook_url: url });
  return res.redirect(303, '/app/connect?ok=saved');
});

appRoutes.get('/app/settings', (req, res) => {
  const s = req.store, liveOk = s.live_approved && twilioReady();
  res.send(appPage(req, {
    title: 'সেটিংস',
    body: html`<div class="split"><form method="post" class="form settings grow"><fieldset class="sheet"><legend>কল</legend>
<label class="dial"><span>অর্ডার আসার <output data-for="delay_seconds">${bn(s.delay_seconds)}</output> সেকেন্ড পরে কল যাবে</span><input type="range" name="delay_seconds" min="1" max="90" value="${s.delay_seconds}"><span class="ends"><i>১</i><i>৯০</i></span></label>
<div class="two"><label>সর্বোচ্চ কতবার কল যাবে<input type="number" name="max_attempts" min="1" max="5" value="${s.max_attempts}"></label><label>না ধরলে কত মিনিট পরে আবার<input type="number" name="retry_minutes" min="1" max="1440" value="${s.retry_minutes}"></label></div>
<div class="modes" role="radiogroup" aria-label="কলের ধরন"><label><input type="radio" name="call_mode" value="test" ${s.call_mode === 'test' && 'checked'}><span><b>টেস্ট মোড</b>ফোন আপনার ব্রাউজারে বাজবে</span></label>
<label><input type="radio" name="call_mode" value="live" ${s.call_mode === 'live' && 'checked'} ${!liveOk && 'disabled'}><span><b>আসল কল</b>${liveOk ? 'কাস্টমারের মোবাইলে ফোন যাবে, প্রতি কলে খরচ হবে' : 'কল সার্ভিস যুক্ত ও অনুমোদিত হলে চালু করা যাবে'}</span></label></div></fieldset>
<fieldset class="sheet"><legend>এআই যা জানবে</legend><div class="two"><label>দোকানের নাম<input name="name" required maxlength="80" value="${s.name}"></label><label>এআই-এর নাম<input name="assistant_name" required maxlength="40" value="${s.assistant_name}"></label></div>
<label>ডেলিভারির তথ্য<textarea name="delivery_info" rows="2" maxlength="600" placeholder="ঢাকায় ১ থেকে ২ দিন, ঢাকার বাইরে ৩ থেকে ৫ দিন লাগে।">${s.delivery_info}</textarea></label>
<label>বাড়তি নির্দেশনা<textarea name="instructions" rows="4" maxlength="1500" placeholder="রিটার্ন নীতি, অফার, কী বলা যাবে না">${s.instructions}</textarea></label>
<p class="hint">${aiReady() ? 'এআই যুক্ত আছে।' : 'এআই key এখনো যুক্ত হয়নি, তাই কলে একটা তৈরি সংলাপ চলবে। সেটা শব্দ মিলিয়ে উত্তর দেয় আর বাড়তি নির্দেশনা মানে না।'}</p></fieldset><button class="btn big">সেভ করুন</button></form>
<aside class="lane hear"><h2>ফোন ধরলে কাস্টমার যা শুনবেন</h2><p>আসসালামু আলাইকুম। আমি <b data-for="assistant_name">${s.assistant_name}</b>, <b data-for="name">${s.name}</b> থেকে এআই সহকারী বলছি। আপনি জামদানি শাড়ি অর্ডার করেছেন, মোট ২,৫৩০ টাকা। অর্ডারটি কি কনফার্ম করব?</p><small>পণ্য আর দাম আসল অর্ডার থেকে বসে।</small></aside></div>`,
  }));
});
appRoutes.post('/app/settings', (req, res) => {
  const b = req.body ?? {}, live = b.call_mode === 'live' && req.store.live_approved && twilioReady();
  update('stores', req.store.id, { ...readSettings(b, req.store), call_mode: live ? 'live' : 'test' });
  res.redirect(303, '/app/settings?ok=saved');
});

appRoutes.post('/app/stores', (req, res) => {
  const name = text(req.body?.name, 80);
  if (name && req.stores.length < 20) run('UPDATE sessions SET store_id = ? WHERE token_hash = ?', createStore(req.user.id, name).id, req.user.token_hash);
  res.redirect(303, '/app');
});
appRoutes.post('/app/stores/:id/open', (req, res) => {
  if (req.stores.some((s) => s.id === req.params.id)) run('UPDATE sessions SET store_id = ? WHERE token_hash = ?', req.params.id, req.user.token_hash);
  res.redirect(303, '/app');
});

appRoutes.get('/app/events', (req, res) => {
  res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
  res.write('retry: 2000\n\n');
  const push = () => res.write('data: change\n\n'), beat = setInterval(() => res.write(': \n\n'), 25_000);
  bus.on(req.store.id, push);
  res.on('close', () => { bus.off(req.store.id, push); clearInterval(beat); });
});

// The browser phone: the merchant plays the customer.
appRoutes.get('/app/phone', (req, res) => {
  const c = one("SELECT * FROM calls WHERE store_id = ? AND mode = 'test' AND status IN ('active','ringing') ORDER BY status, dialed_at LIMIT 1", req.store.id);
  res.set('cache-control', 'no-store');
  if (!c) return res.json({ call: null });
  return res.json({ call: { id: c.id, status: c.status, shop: req.store.name, name: getOrder(c.order_id).customer_name, lines: getMessages(c.id).map(({ role, text: t }) => ({ role, text: t })) } });
});
appRoutes.post('/app/phone/inbound', async (req, res) => {
  if (req.store.call_mode === 'test') await answer(startInbound(req.store, '01700000000', 'test'));
  res.redirect(303, '/app');
});
appRoutes.param('call', (req, res, next, id) => {
  const c = getCall(id);
  return c?.store_id === req.store.id && c.mode === 'test' ? next() : res.status(404).json({ error: 'কলটি নেই' });
});
appRoutes.post('/app/phone/:call/answer', async (req, res) => res.json((await answer(req.params.call)) ?? { gone: true }));
appRoutes.post('/app/phone/:call/say', async (req, res) => res.json((await customerSays(req.params.call, req.body?.text)) ?? { gone: true }));
appRoutes.post('/app/phone/:call/hangup', (req, res) => {
  endCall(req.params.call, getCall(req.params.call).status === 'ringing' ? 'no_answer' : 'completed');
  res.json({ ok: true });
});
