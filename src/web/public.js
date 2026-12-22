import { Router } from 'express';
import { readFileSync } from 'node:fs';
import { html, trusted } from './html.js';
import { page, logo } from './layout.js';
import { config } from '../config.js';
import { text } from '../util.js';
import { signUp, checkPassword, startSession, endSession, currentUser, rateLimit, sameOrigin } from '../auth.js';

export const notFoundPage = () => page({
  title: 'পাতাটি নেই', cls: 'auth',
  body: html`<main class="lost"><a href="/" class="home">${logo}</a><p class="big-line">এই নম্বরে<br>কেউ নেই।</p><p>পাতাটি সরানো হয়েছে, অথবা লিংকটা ভুল।</p><a class="btn big" href="/">প্রথম পাতায় যান</a></main>${waves}`,
});
export const publicRoutes = Router();
const waves = trusted(readFileSync(new URL('./waves.svg', import.meta.url), 'utf8'));

const code = `POST ${config.baseUrl}/api/v1/orders
Authorization: Bearer ho_...

{
  "order_id": "1042",
  "customer": {
    "name": "নাসরিন আক্তার",
    "phone": "01712345678",
    "address": "মিরপুর ১০, ঢাকা"
  },
  "items": [
    { "name": "জামদানি শাড়ি", "price": 2450, "qty": 1 }
  ],
  "shipping": 80
}`;

const faq = [
  ['ফোনটা কি মানুষ করে?', 'না, এআই করে। কলের শুরুতেই সে নিজেকে দোকানের এআই সহকারী বলে পরিচয় দেয়। কাস্টমার মানুষের সাথে কথা বলতে চাইলে অর্ডারটি আপনার কাছে "দেখা দরকার" হিসেবে চলে আসে।'],
  ['কাস্টমার ফোন না ধরলে?', 'আপনি যতবার আর যত মিনিট পরপর ঠিক করে দেবেন, ততবার আবার কল যাবে। এরপরও না ধরলে অর্ডারে "ধরেনি" লেখা থাকবে।'],
  ['কল করার আগে পরীক্ষা করা যাবে?', 'হ্যাঁ। টেস্ট মোডে কলটা আপনার ব্রাউজারেই বাজে। আপনি কাস্টমার সেজে লিখে বা মুখে কথা বলে পুরো কলটা দেখতে পারবেন।'],
  ['কাস্টমার দাম কমাতে বললে?', 'দাম সবসময় আপনার অর্ডার আর পণ্যের তালিকা থেকে আসে। কথোপকথনে কিছু বলে দাম বদলানো যায় না।'],
];

publicRoutes.get('/', (req, res) => {
  const inside = currentUser(req);
  res.send(page({
    title: 'অর্ডার পড়লেই ফোন', cls: 'site', script: 'landing.js',
    body: html`<div class="night"><header class="site-head"><a href="/">${logo}</a><nav><a class="plain wide" href="#connect">সংযোগ</a><a class="plain wide" href="#faq">প্রশ্ন</a>
${inside ? html`<a class="btn" href="/app">ড্যাশবোর্ড</a>` : html`<a class="plain" href="/login">লগইন</a><a class="btn" href="/signup">শুরু করুন</a>`}</nav></header>
<section class="hero wrap"><div class="pitch"><h1>অর্ডার পড়ল।<br><em><output id="secs">১০</output> সেকেন্ডে</em> ফোন গেল।</h1>
<p>এআই আপনার কাস্টমারকে ফোন করে বাংলায় কথা বলে, পণ্য, দাম আর ঠিকানা মিলিয়ে নেয়। অর্ডার নিজে থেকেই কনফার্ম হয়ে যায়।</p>
<label class="dial"><span>কত সেকেন্ড পরে কল যাবে?</span><input id="delay" type="range" min="1" max="90" value="10"><span class="ends"><i>১</i><i>৯০</i></span></label>
<div class="cta"><a class="btn big" href="/signup">আপনার দোকান যোগ করুন</a><button class="btn ghost big" id="replay" type="button">কলটা আবার দেখুন</button></div></div>
<div class="demo" aria-hidden="true"><div class="slip-card" id="slip"><div class="slip-top"><b>ক্যাশ মেমো</b><span>নং ১০৪২</span></div>
<dl><dt>নাম</dt><dd>নাসরিন আক্তার</dd><dt>ঠিকানা</dt><dd id="addr">মিরপুর ১০, ঢাকা</dd></dl>
<table><tr><td>জামদানি শাড়ি</td><td>১</td><td>২,৪৫০</td></tr><tr><td>ডেলিভারি</td><td></td><td>৮০</td></tr><tr class="sum"><td>মোট</td><td></td><td>৳২,৫৩০</td></tr></table>
<span class="stamp">কনফার্ম</span></div><div class="talk"><div class="talk-top"><span class="pulse"></span><span id="talk-state">কল যাচ্ছে</span></div><ol id="lines"></ol></div></div></section>${waves}</div>
<main><section class="how wrap"><h2>অর্ডার থেকে কনফার্ম, এক কলেই</h2><ol>${step('০ সেকেন্ড', 'কাস্টমার অর্ডার করলেন', 'আপনার ওয়েবসাইট থেকে নাম, ফোন, ঠিকানা আর পণ্য চলে আসে।')}
${step('১০ সেকেন্ড', 'এআই ফোন করল', 'কত সেকেন্ড পরে যাবে সেটা আপনি ঠিক করেন। কাস্টমার তখনো ফোনের কাছেই আছেন।')}${step('কলের মধ্যে', 'কথা বলে মিলিয়ে নিল', 'পণ্যের সাইজ, রং, দাম বা ডেলিভারির সময় জানতে চাইলে এআই উত্তর দেয়।')}${step('কল শেষ', 'ড্যাশবোর্ডে কনফার্ম', 'অর্ডারের অবস্থা নিজে থেকেই বদলায়, পুরো কথোপকথনও লেখা থাকে।')}</ol></section>
<section class="band wrap"><h2>যে কলগুলো আপনাকে আর করতে হবে না</h2><div class="cases">
<article><h3>ঠিকানা বদল</h3><p class="c">বাসা পাল্টেছি, এখন উত্তরা ৭ নম্বর সেক্টরে।</p><p class="a">উত্তরা ৭ নম্বর সেক্টর লিখে নিলাম। রোড আর বাসা নম্বরটা বলবেন?</p><span class="mini">ঠিকানা আপডেট</span></article>
<article><h3>পরিমাণ বদল</h3><p class="c">একটা না, দুইটা দিয়েন।</p><p class="a">দুইটা করে দিলাম, ডেলিভারিসহ মোট ৪,৯৮০ টাকা। কনফার্ম করব?</p><span class="mini">মোট নতুন করে হিসাব</span></article>
<article><h3>এখন ব্যস্ত</h3><p class="c">আমি মিটিংয়ে, আধা ঘণ্টা পরে ফোন দেন।</p><p class="a">ঠিক আছে, আধা ঘণ্টা পরে আবার কল করব।</p><span class="mini">৩০ মিনিট পরে কল</span></article>
<article><h3>অর্ডার চাই না</h3><p class="c">ভুল করে অর্ডার হয়ে গেছে, লাগবে না।</p><p class="a">বুঝেছি, অর্ডারটি বাতিল করে দিলাম।</p><span class="mini no">কারণসহ বাতিল</span></article></div></section>

<section class="show wrap"><div><h2>সব কল এক জায়গায়, চলার সময়েই</h2><p>কে কখন ফোন পাবেন, কার সাথে কথা চলছে আর কোন অর্ডারে আপনার হাত লাগবে, ড্যাশবোর্ড খুললেই দেখা যায়।</p></div>
<div class="lane sample" aria-hidden="true"><h2>এখন যা চলছে <small>নমুনা</small></h2><ol><li class="active"><div><span class="clock"><b>০:৪২</b><small>কথা চলছে</small></span><span><b>নাসরিন আক্তার</b><small>#১০৪২ · ৳২,৫৩০</small></span><span class="last">মিরপুর ১১ করে দিলাম। বাকি সব ঠিক আছে?</span></div></li>
<li><div><span class="clock"><b>০:০৬</b><small>কল যাবে</small></span><span><b>করিম উদ্দিন</b><small>#১০৪৩ · ৳১,৩৩০</small></span></div></li><li><div><span class="clock"><b>২৮:১০</b><small>কল যাবে</small></span><span><b>সাদিয়া ইসলাম</b><small>#১০৩৯ · ৳১,৮৮০</small></span><span class="last">কাস্টমার পরে কল করতে বলেছেন</span></div></li></ol></div></section>
<div class="night"><section class="connect wrap" id="connect"><div><h2>যে ওয়েবসাইটই হোক, জুড়ে দিন</h2><p><b>WooCommerce:</b> ওয়েবহুকের লিংক আর সিক্রেট কপি করে বসালেই অর্ডার আসতে শুরু করে। কোনো প্লাগইন লাগে না।</p>
<p><b>নিজের বানানো সাইট:</b> অর্ডার সেভ হওয়ার পরে একটা API অনুরোধ পাঠান। কল শেষ হলে ফলাফল আপনার সাইটে ফেরত যাবে।</p><a class="btn" href="/signup">API key নিন</a></div><pre><code>${code}</code></pre></section></div>
<section class="faq wrap" id="faq"><h2>সাধারণ প্রশ্ন</h2><div>${faq.map(([q, a]) => html`<details><summary>${q}</summary><p>${a}</p></details>`)}</div></section>
<section class="night close"><div class="wrap"><h2>প্রথম কলটা নিজেই ধরে দেখুন</h2><p>দোকানের নাম দিন, একটা টেস্ট অর্ডার করুন। ফোনটা আপনার ব্রাউজারেই বাজবে।</p><a class="btn big" href="/signup">শুরু করুন</a></div>${waves}</section></main>
<footer class="site-foot">${logo}<span>অনলাইন দোকানের জন্য এআই ফোন কল</span></footer>`,
  }));
});

const step = (at, title, body) => html`<li><time>${at}</time><h3>${title}</h3><p>${body}</p></li>`;

const authPage = (kind, { error, v = {} } = {}) => {
  const up = kind === 'signup';
  return page({
    title: up ? 'অ্যাকাউন্ট খুলুন' : 'লগইন', cls: 'auth',
    body: html`<main><div class="auth-pitch"><a href="/" class="home">${logo}</a><p class="big-line">${up ? html`প্রথম কলটা<br>আপনিই ধরবেন।` : html`আবার দেখা হয়ে<br>ভালো লাগল।`}</p><p>${up ? 'অ্যাকাউন্ট খুলে একটা টেস্ট অর্ডার দিন, ফোন এই ব্রাউজারেই বাজবে।' : 'আপনার অর্ডার আর কলগুলো ভেতরে আছে।'}</p></div><div class="auth-form"><form method="post" class="slip-card form"><h1>${up ? 'আপনার দোকান যোগ করুন' : 'লগইন করুন'}</h1>
${error && html`<p class="error" role="alert">${error}</p>`}
${up && html`<label>আপনার নাম<input name="name" required maxlength="80" autocomplete="name" value="${v.name}"></label><label>দোকানের নাম<input name="shop" required maxlength="80" autocomplete="organization" value="${v.shop}"></label>`}
<label>ইমেইল<input type="email" name="email" required maxlength="200" autocomplete="email" value="${v.email}"></label>
<label>পাসওয়ার্ড<input type="password" name="password" required ${up ? html`minlength="8" autocomplete="new-password"` : html`autocomplete="current-password"`} maxlength="200">${up && html`<small>কমপক্ষে ৮ অক্ষর</small>`}</label>
<button class="btn big">${up ? 'অ্যাকাউন্ট খুলুন' : 'লগইন'}</button></form>
<p>${up ? html`অ্যাকাউন্ট আছে? <a href="/login">লগইন করুন</a>` : html`নতুন এসেছেন? <a href="/signup">অ্যাকাউন্ট খুলুন</a>`}</p></div></main>${waves}`,
  });
};
const limit = rateLimit(20, 10 * 60_000);
for (const kind of ['login', 'signup']) publicRoutes.get(`/${kind}`, (req, res) => (currentUser(req) ? res.redirect('/app') : res.send(authPage(kind))));

publicRoutes.post('/signup', sameOrigin, limit, async (req, res) => {
  const b = req.body ?? {}, password = String(b.password ?? '');
  const v = { name: text(b.name, 80), shop: text(b.shop, 80), email: text(b.email, 200).toLowerCase() };
  const fail = (error) => res.status(400).send(authPage('signup', { error, v }));
  if (!v.name || !v.shop || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return fail('নাম, দোকানের নাম আর সঠিক ইমেইল দিন');
  if (password.length < 8 || password.length > 200) return fail('পাসওয়ার্ড ৮ থেকে ২০০ অক্ষরের হতে হবে');
  const id = await signUp({ ...v, password });
  if (!id) return fail('এই ইমেইলে আগে থেকেই অ্যাকাউন্ট আছে');
  startSession(res, id);
  res.redirect(303, '/app');
});
publicRoutes.post('/login', sameOrigin, limit, async (req, res) => {
  const email = text(req.body?.email, 200).toLowerCase();
  const id = await checkPassword(email, String(req.body?.password ?? '').slice(0, 200));
  if (!id) return res.status(400).send(authPage('login', { error: 'ইমেইল বা পাসওয়ার্ড মেলেনি', v: { email } }));
  startSession(res, id);
  res.redirect(303, '/app');
});
publicRoutes.post('/logout', sameOrigin, (req, res) => { endSession(req, res); res.redirect(303, '/'); });
