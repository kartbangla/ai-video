import { getOrder, getProducts, getStore, itemsText } from '../orders.js';
import { bnDigits, spokenTaka, toAscii } from '../util.js';
import { runTool } from './tools.js';

// Fixed-dialogue agent for trying the product without an AI key. It follows keywords, not meaning.
const words = (s) => s.normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const YES = new Set(['হ্যাঁ', 'হ্যা', 'হা', 'হাঁ', 'জি', 'জ্বি', 'জী', 'হুম', 'ঠিক', 'আচ্ছা', 'কনফার্ম', 'করুন', 'করেন', 'yes', 'ok', 'okay', 'ji', 'ha', 'hae', 'hea', 'thik', 'confirm']
  .map((w) => w.normalize('NFC')));
const NO = new Set(['না', 'নাহ', 'নেই', 'নয়', 'ভুল', 'বদলাব', 'বদলান', 'no', 'na', 'nah'].map((w) => w.normalize('NFC')));
const has = (s, re) => re.test(s.normalize('NFC').toLowerCase());
const CANCEL = /বাতিল|ক্যানসেল|লাগবে না|নেব না|নিব না|নিবো না|নেবো না|চাই না|করিনি|cancel|lagbe na|nibo na/;
const LATER = /ব্যস্ত|পরে কল|পরে ফোন|পরে কথা|busy|pore/;
const HUMAN = /মানুষ|মালিক|অভিযোগ|রং নাম্বার|রং নম্বর|human|manush/;
const PRICE = /কত|দাম|টাকা|koto|dam|price/;
const WHEN = /কবে|কতদিন|কত দিন|কখন|ডেলিভারি|kobe|delivery/;

const NUMBERS = { এক: 1, একটা: 1, একটি: 1, দুই: 2, দুটো: 2, দুইটা: 2, দুটি: 2, তিন: 3, তিনটা: 3, চার: 4, চারটা: 4, পাঁচ: 5, পাঁচটা: 5 };
function findItems(said, products) {
  const s = said.normalize('NFC').toLowerCase();
  const hits = products.filter((p) => s.includes(p.name.normalize('NFC').toLowerCase()));
  const digit = /\d+/.exec(hits.reduce((t, p) => t.replace(p.name.normalize('NFC').toLowerCase(), ' '), toAscii(s)));
  const word = words(said).find((w) => NUMBERS[w]);
  const qty = digit ? Number(digit[0]) : word ? NUMBERS[word] : 1;
  return hits.map((p) => ({ name: p.name, qty: Math.min(1000, Math.max(1, qty)) }));
}

export const scriptAgent = {
  start: ({ inbound }) => ({ step: inbound ? 'items' : 'agree', misses: 0 }),

  async reply({ state, orderId, said }) {
    const order = getOrder(orderId), store = getStore(order.store_id);
    const no = words(said).some((w) => NO.has(w)), yes = !no && words(said).some((w) => YES.has(w));
    const go = (step, text) => { state.step = step; state.misses = 0; return { text }; };
    const act = (name, input, text) => {
      const r = runTool(orderId, name, input);
      return r.outcome ? { text, outcome: r.outcome } : null;
    };
    const askAddress = () => {
      const o = getOrder(orderId);
      if (!o.customer_name) return go('name', 'আপনার নামটা বলবেন?');
      return o.address ? go('address', `ডেলিভারি যাবে ${o.address} ঠিকানায়। ঠিকানাটা কি ঠিক আছে?`)
        : go('new_address', 'ডেলিভারির পুরো ঠিকানাটা বলবেন?');
    };
    const confirm = () => act('confirm_order', {}, `ধন্যবাদ, আপনার অর্ডার কনফার্ম হয়েছে। মোট ${spokenTaka(getOrder(orderId).total)}। আসসালামু আলাইকুম।`) || askAddress();

    if (state.step === 'new_address') {
      if (said.trim().length < 6) return go('new_address', 'বাসা বা রোড, এলাকা আর জেলাসহ ঠিকানাটা বলবেন?');
      runTool(orderId, 'update_delivery', { customer_name: order.customer_name, address: said });
      return askAddress();
    }
    if (state.step === 'name') {
      runTool(orderId, 'update_delivery', { customer_name: said, address: order.address });
      return askAddress();
    }
    if (state.step === 'reason') return act('cancel_order', { reason: said }, 'ঠিক আছে, অর্ডারটি বাতিল করে দিলাম। ধন্যবাদ।');

    if (has(said, HUMAN)) return act('hand_to_human', { reason: `কাস্টমার বলেছেন: ${said}` }, 'ঠিক আছে, দোকান থেকে একজন আপনার সাথে যোগাযোগ করবেন। ধন্যবাদ।');
    if (has(said, CANCEL)) return go('reason', 'ঠিক আছে। কেন বাতিল করতে চাইছেন, একটু বলবেন?');
    if (has(said, LATER)) return act('call_back_later', { minutes: 30 }, `ঠিক আছে, ${bnDigits(30)} মিনিট পরে আবার কল করব। ধন্যবাদ।`);

    if (state.step === 'items') {
      const products = getProducts(store.id);
      const found = findItems(said, products);
      if (found.length) {
        const merged = new Map(order.items.map((i) => [i.name, { name: i.name, qty: i.qty }]));
        for (const f of found) merged.set(f.name, f);
        runTool(orderId, 'update_items', { items: [...merged.values()] });
        const o = getOrder(orderId);
        return go('items', `${itemsText(o.items)}, মোট ${spokenTaka(o.total)}। আর কিছু লাগবে?`);
      }
      if (order.items.length && (no || yes)) return askAddress();
      if (products.length && !state.misses++) return { text: `আমাদের কাছে আছে ${products.slice(0, 4).map((p) => p.name).join(', ')}। কোনটা নেবেন?` };
      return act('hand_to_human', { reason: `কাস্টমার চেয়েছেন: ${said}` }, 'দোকান থেকে একজন আপনাকে ফোন করে জানাবেন। ধন্যবাদ।');
    }

    const asked = has(said, /কেমন|বিস্তারিত|সাইজ|রং|রঙ|কাপড়|details|size|color/) && order.items.filter((i) => i.details || getProducts(store.id).some((p) => p.name === i.name && p.info));
    const again = state.step === 'address' ? 'ঠিকানাটা কি ঠিক আছে?' : 'অর্ডারটি কি কনফার্ম করব?';
    if (asked) {
      const info = new Map(getProducts(store.id).map((p) => [p.name, p.info]));
      return { text: asked.length ? `${asked.map((i) => `${i.name}: ${i.details || info.get(i.name)}`).join('। ')}। ${again}` : `এটা দোকান থেকে আপনাকে জানিয়ে দেওয়া হবে। ${again}` };
    }
    if (has(said, WHEN)) return { text: `${store.delivery_info || 'ডেলিভারির সময় দোকান থেকে জানিয়ে দেওয়া হবে।'} ${again}` };
    if (has(said, PRICE)) return { text: `ডেলিভারিসহ মোট ${spokenTaka(order.total)}। ${again}` };
    if (state.step === 'address') {
      if (yes) return confirm();
      if (no) return go('new_address', 'সঠিক ঠিকানাটা বলবেন?');
    } else {
      if (yes) return askAddress();
      if (no && has(said, /ঠিকানা|address|thikana/)) return go('new_address', 'সঠিক ঠিকানাটা বলবেন?');
      if (no) return go('reason', 'ঠিক আছে। কেন বাতিল করতে চাইছেন, একটু বলবেন?');
    }
    if (state.misses++ < 2) return { text: `দুঃখিত, বুঝতে পারিনি। ${again}` };
    return act('hand_to_human', { reason: `কথা বোঝা যায়নি। শেষ কথা: ${said}` }, 'দোকান থেকে একজন আপনার সাথে কথা বলবেন। ধন্যবাদ।');
  },
};
