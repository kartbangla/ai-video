import { html } from './html.js';
import { config } from '../config.js';
import { STATUS } from '../orders.js';

const ICONS = {
  home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  orders: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  calls: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z',
  products: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8',
  connect: 'M9 15l6-6M10 6l1.500-1.500a4 4 0 0 1 6 6L16 12M14 18l-1.500 1.500a4 4 0 0 1-6-6L8 12',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
};
export const icon = (n) => html`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;
export const logo = html`<span class="logo"><svg viewBox="0 0 32 32" aria-hidden="true"><path class="slip" d="M5 2h22v28l-3.700-2.500L19.700 30 16 27.500 12.300 30l-3.600-2.500L5 30z"/><path class="wire" d="M11 9h2.600l1.300 3.400-1.700 1a7.500 7.500 0 0 0 3.500 3.500l1-1.700L21 16.500V19a1.500 1.500 0 0 1-1.500 1.500A10.500 10.500 0 0 1 9.500 10.500 1.500 1.500 0 0 1 11 9z"/></svg>${config.brand}</span>`;
export const badge = (s) => html`<span class="badge ${s}">${STATUS[s]}</span>`;

export const page = ({ title, body, cls = '', script }) => `<!doctype html>${html`<html lang="bn"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · ${config.brand}</title>
<meta name="description" content="অনলাইন দোকানে অর্ডার পড়লেই এআই কাস্টমারকে ফোন করে অর্ডার কনফার্ম করে।">
<link rel="icon" href="/favicon.svg"><link rel="preload" href="/fonts/anek-bangla-bengali-standard-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">${script && html`<script src="/${script}" defer></script>`}</head><body class="${cls}">${body}</body></html>`}`;

const NAV = [['/app', 'home', 'সারাংশ'], ['/app/orders', 'orders', 'অর্ডার'], ['/app/calls', 'calls', 'কথোপকথন'],
  ['/app/products', 'products', 'পণ্য'], ['/app/connect', 'connect', 'সংযোগ'], ['/app/settings', 'settings', 'সেটিংস']];

export function appPage(req, { title, body, actions }) {
  const { store, stores, user } = req;
  const active = NAV.map((n) => n[0]).filter((p) => req.path === p || (p !== '/app' && req.path.startsWith(p))).pop() ?? '/app';
  const flash = { saved: 'সেভ হয়েছে', order: 'অর্ডার তৈরি হয়েছে, একটু পরেই কল আসবে', deleted: 'মুছে ফেলা হয়েছে', call: 'কল যাচ্ছে' }[req.query.ok];
  return page({
    title, cls: 'app', script: 'app.js',
    body: html`<a class="skip" href="#main">মূল অংশে যান</a><aside class="side">
<a class="brand" href="/app">${logo}</a>
<nav aria-label="প্রধান">${NAV.map(([href, i, label]) => html`<a href="${href}" ${href === active ? html`aria-current="page"` : ''}>${icon(i)}<span>${label}</span></a>`)}</nav>
<div class="who"><details class="store-menu"><summary><b>${store.name}</b><small>${store.call_mode === 'live' ? 'আসল কল চালু' : 'টেস্ট মোড'}</small></summary>
<div class="menu">${stores.filter((s) => s.id !== store.id).map((s) => html`<form method="post" action="/app/stores/${s.id}/open"><button>${s.name}</button></form>`)}
<form method="post" action="/app/stores" class="new-store"><input name="name" required maxlength="80" placeholder="নতুন দোকানের নাম" aria-label="নতুন দোকানের নাম"><button>যোগ করুন</button></form>
<form method="post" action="/logout"><button>লগআউট (${user.name})</button></form></div></details></div></aside>
<main id="main"><header class="top"><h1>${title}</h1><div class="actions">${actions}</div></header>
${flash && html`<p class="flash" role="status">${flash}</p>`}<div id="live" class="enter">${body}</div></main>
<section id="phone" class="phone" aria-label="টেস্ট ফোন" hidden></section>`,
  });
}
