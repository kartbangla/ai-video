const bn = (n) => new Intl.NumberFormat('bn-BD', { useGrouping: false }).format(n);
const pad = (n) => (n < 10 ? '০' : '') + bn(n);
const clock = (s) => (s >= 3600 ? `${bn(Math.floor(s / 3600))} ঘ ${bn(Math.floor((s % 3600) / 60))} মি` : `${bn(Math.floor(s / 60))}:${pad(s % 60)}`);

function tick() {
  for (const el of document.querySelectorAll('[data-until]')) el.textContent = clock(Math.max(0, Math.ceil((el.dataset.until - Date.now()) / 1000)));
  for (const el of document.querySelectorAll('[data-since]')) el.textContent = clock(Math.max(0, Math.floor((Date.now() - el.dataset.since) / 1000)));
}
tick();
setInterval(tick, 500);

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'কপি হয়েছে'; } catch { b.textContent = 'কপি হয়নি'; }
  setTimeout(() => { b.textContent = 'কপি'; }, 1600);
});
document.addEventListener('input', (e) => {
  const out = e.target.name && document.querySelector(`[data-for="${e.target.name}"]`);
  if (out) out.textContent = e.target.type === 'range' ? bn(e.target.value) : e.target.value;
});

/* Test order: the memo fills in while typing */
const orderForm = document.getElementById('order-form');
function memo() {
  const v = Object.fromEntries(new FormData(orderForm)), ascii = (s) => String(s).replace(/[০-৯]/g, (d) => '০১২৩৪৫৬৭৮৯'.indexOf(d)).replace(/,/g, '');
  const money = (n) => (Number.isFinite(n) ? new Intl.NumberFormat('bn-BD', { maximumFractionDigits: 2 }).format(n) : '—');
  const line = ascii(v.price) * v.qty, ship = Number(ascii(v.shipping));
  const show = { ...v, phone: ascii(v.phone).replace(/\d/g, (d) => bn(d)), qty: money(Number(v.qty)), line: money(line), shipping: money(ship), total: `৳${money(line + ship)}` };
  for (const n of document.querySelectorAll('[data-m]')) n.textContent = show[n.dataset.m] || '—';
}
if (orderForm) { orderForm.addEventListener('input', memo); memo(); }

/* Live refresh: pages without a form being filled in are re-read when something changes. */
const live = document.getElementById('live');
const LIVE = /^\/app(\/orders(\/ord_[\w-]+)?|\/calls)?$/.test(location.pathname);
let pending = null;
setTimeout(() => live.classList.remove('enter'), 1600); // entrance plays once, not on every live update
async function refresh() {
  pending = null;
  const url = new URL(location.href);
  url.searchParams.delete('ok');
  const res = await fetch(url).catch(() => null);
  if (!res?.ok || res.redirected) return;
  if (live.contains(document.activeElement) && document.activeElement.matches('input')) return;
  const next = new DOMParser().parseFromString(await res.text(), 'text/html');
  live.classList.remove('enter');
  live.replaceChildren(...next.getElementById('live').childNodes);
  document.querySelector('.actions').replaceChildren(...next.querySelector('.actions').childNodes);
  tick();
}
const changed = () => {
  if (LIVE) pending ??= setTimeout(refresh, 150);
  syncPhone();
};

/* Browser phone */
const box = document.getElementById('phone');
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let call = null, busy = false, voice = true, ringer = null, closing = null, syncSeq = 0;
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const post = (path, body) => fetch(`/app/phone/${call.id}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }).then((r) => r.json());

function speak(text) {
  if (!voice || !window.speechSynthesis) return;
  const v = speechSynthesis.getVoices().find((x) => x.lang.startsWith('bn'));
  if (!v) return; // reading Bangla with another language's voice is worse than silence
  speechSynthesis.cancel();
  speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(text), { voice: v, lang: v.lang }));
}
function ring(on) {
  clearInterval(ringer);
  ringer = null;
  if (!on) return;
  const beep = () => {
    try {
      const ac = (ring.ac ??= new AudioContext());
      if (ac.state !== 'running') return;
      for (const at of [0, 0.4]) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = 440;
        g.gain.setValueAtTime(0.07, ac.currentTime + at);
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + at + 0.3);
        o.connect(g).connect(ac.destination);
        o.start(ac.currentTime + at);
        o.stop(ac.currentTime + at + 0.3);
      }
    } catch { /* no sound available */ }
  };
  beep();
  ringer = setInterval(beep, 2000);
}
async function syncPhone() {
  if (busy || closing) return;
  const seq = ++syncSeq;
  const r = await fetch('/app/phone').then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (!r || busy || closing || seq !== syncSeq) return;
  const same = call && r.call && call.id === r.call.id && call.status === r.call.status && call.lines.length === r.call.lines.length;
  if (same) return;
  call = r.call;
  draw();
}
function draw(ended = false) {
  ring(call?.status === 'ringing');
  box.hidden = !call;
  if (!call) return box.replaceChildren();
  const head = el('header', {}, el('small', { textContent: `টেস্ট ফোন · আপনি ${call.name || 'কাস্টমার'}` }), el('b', { textContent: call.shop }),
    el('span', { textContent: ended ? 'কল শেষ' : call.status === 'ringing' ? 'ফোন করছে…' : 'কথা চলছে' }));
  if (call.status === 'ringing') {
    box.replaceChildren(head, el('div', { className: 'keys' },
      el('button', { className: 'btn no', textContent: 'কেটে দিন', onclick: hang }), el('button', { className: 'btn yes', textContent: 'ধরুন', onclick: pick })));
    return;
  }
  const list = el('ol', { className: 'lines' }, ...call.lines.map((l) => el('li', { className: l.role, textContent: l.text })));
  if (busy) list.append(el('li', { className: 'agent typing', textContent: '…' }));
  const kids = [head, list];
  if (!ended) {
    const input = el('input', { name: 'said', autocomplete: 'off', maxLength: 1000, placeholder: 'কাস্টমার হিসেবে উত্তর দিন', ariaLabel: 'আপনার উত্তর', disabled: busy });
    const quick = el('div', { className: 'quick' }, ...['জি, ঠিক আছে', 'না, ঠিকানা ভুল', 'পরে কল করুন', 'কবে পাব?'].map((t) => el('button', { type: 'button', textContent: t, disabled: busy, onclick: () => sayIt(t) })));
    const form = el('form', { onsubmit: (e) => { e.preventDefault(); sayIt(input.value); } }, input);
    if (Recognition) form.append(el('button', { type: 'button', className: 'mic', textContent: 'বলুন', disabled: busy, onclick: (e) => listen(e.target, input) }));
    form.append(el('button', { className: 'btn', textContent: 'পাঠান', disabled: busy }));
    kids.push(quick, form, el('div', { className: 'keys' },
      el('button', { className: 'link', textContent: voice ? 'শব্দ বন্ধ' : 'শব্দ চালু', onclick: () => { voice = !voice; if (!voice) window.speechSynthesis?.cancel(); draw(); } }),
      el('button', { className: 'btn no', textContent: 'কল কাটুন', onclick: hang })));
    box.replaceChildren(...kids);
    if (!busy) input.focus({ preventScroll: true });
  } else box.replaceChildren(...kids);
  list.scrollTop = list.scrollHeight;
}
function listen(button, input) {
  window.speechSynthesis?.cancel();
  const r = new Recognition();
  r.lang = 'bn-BD';
  button.textContent = 'শুনছি…';
  r.onresult = (e) => sayIt(e.results[0][0].transcript);
  r.onerror = () => { input.placeholder = 'শোনা যায়নি, লিখে উত্তর দিন'; };
  r.onend = () => { button.textContent = 'বলুন'; };
  r.start();
}
async function attempt(fn) {
  busy = true;
  draw();
  let r = null;
  try { r = await fn(); } catch { /* handled below */ }
  busy = false;
  return r;
}
async function pick() {
  ring(false);
  const r = await attempt(() => post('answer'));
  if (!r?.text) { call = null; draw(); return syncPhone(); }
  call.status = 'active';
  call.lines = [{ role: 'agent', text: r.text }];
  draw();
  speak(r.text);
}
async function sayIt(text) {
  if (!text.trim() || busy) return;
  call.lines.push({ role: 'customer', text });
  const r = await attempt(() => post('say', { text }));
  if (r?.gone) { finish(); return; }
  call.lines.push({ role: 'agent', text: r?.text ?? 'সংযোগে সমস্যা হয়েছে, আবার চেষ্টা করুন।' });
  if (r?.text) speak(r.text);
  if (r?.end) finish(); else draw();
}
async function hang() {
  window.speechSynthesis?.cancel();
  await post('hangup').catch(() => {});
  call = null;
  draw();
  syncPhone();
}
function finish() {
  draw(true);
  closing = setTimeout(() => { closing = null; call = null; draw(); syncPhone(); }, 4500);
}

/* Browsers allow about six connections per site, so only the tab in view keeps one open. */
let events = null;
function connect() {
  if (document.hidden) { events?.close(); events = null; return; }
  if (events) return;
  events = new EventSource('/app/events');
  events.onmessage = changed;
}
document.addEventListener('visibilitychange', () => { connect(); if (!document.hidden) changed(); });
connect();
syncPhone();
