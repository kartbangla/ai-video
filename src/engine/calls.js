import { one, all, run, insert, update, transaction } from '../db.js';
import { config, aiReady, twilioReady } from '../config.js';
import { newId, notify, spokenTaka, dayStart, normalizePhone, text as clean } from '../util.js';
import { getOrder, getStore, insertOrder, itemsText, queueCall, setStatus } from '../orders.js';
import { claudeAgent } from './claude.js';
import { scriptAgent } from './script.js';
import { placeCall, hangUp } from './twilio.js';

const agents = { claude: claudeAgent, script: scriptAgent };
export const getCall = (id) => one('SELECT * FROM calls WHERE id = ?', id);
export const getMessages = (callId) => all('SELECT * FROM messages WHERE call_id = ? ORDER BY id', callId);
const isOpen = (c) => c.status === 'ringing' || c.status === 'active';
const say = (callId, role, text) => insert('messages', { call_id: callId, role, text, at: Date.now() });

/** Turns of one call run one after another. */
const queues = new Map();
function inOrder(callId, fn) {
  const next = (queues.get(callId) ?? Promise.resolve()).then(fn);
  const settled = next.catch(() => {}).then(() => { if (queues.get(callId) === settled) queues.delete(callId); });
  queues.set(callId, settled);
  return next;
}

/** Starts every call whose time has come. */
export async function dialDue(now = Date.now()) {
  const due = all("SELECT * FROM calls WHERE status = 'queued' AND due_at <= ? ORDER BY due_at LIMIT 50", now);
  await Promise.all(due.map(dial));
}

async function dial(call) {
  const now = Date.now();
  const claimed = run("UPDATE calls SET status = 'ringing', dialed_at = ?, active_at = ? WHERE id = ? AND status = 'queued'", now, now, call.id);
  if (!claimed.changes) return;
  const order = getOrder(call.order_id), store = getStore(call.store_id);
  if (call.mode === 'live') {
    const { n } = one("SELECT COUNT(*) AS n FROM calls WHERE store_id = ? AND mode = 'live' AND dialed_at >= ? AND id <> ?", store.id, dayStart(now), call.id);
    const stop = !store.live_approved || !twilioReady() ? 'আসল কল চালু নেই'
      : n >= config.maxDailyLiveCalls ? 'আজকের কলের সীমা শেষ' : null;
    if (stop) {
      update('calls', call.id, { status: 'failed', ended_at: now });
      return setStatus(order, 'review', stop);
    }
  }
  setStatus(order, 'calling');
  if (call.mode === 'live') {
    try {
      const sid = await placeCall(call.id, order.phone);
      update('calls', call.id, { provider_id: sid });
    } catch (e) {
      console.error('[twilio] could not place call', call.id, e.message);
      endCall(call.id, 'failed');
    }
  }
}

/** The customer picked up. Returns the opening sentence. */
export function answer(callId) {
  return inOrder(callId, () => {
    const call = getCall(callId);
    if (call?.status !== 'ringing') return null;
    const order = getOrder(call.order_id), store = getStore(call.store_id), inbound = call.direction === 'inbound';
    const intro = `আসসালামু আলাইকুম। আমি ${store.assistant_name}, ${store.name} থেকে এআই সহকারী বলছি।`;
    const greeting = inbound ? `${intro} কীভাবে সাহায্য করতে পারি?`
      : `${intro} আপনি ${itemsText(order.items)} অর্ডার করেছেন, মোট ${spokenTaka(order.total)}। অর্ডারটি কি কনফার্ম করব?`;
    const engine = aiReady() ? 'claude' : 'script', now = Date.now();
    const state = agents[engine].start({ store, order, inbound, greeting });
    update('calls', call.id, { status: 'active', engine, state: JSON.stringify(state), answered_at: now, active_at: now });
    say(call.id, 'agent', greeting);
    notify(call.store_id);
    return { text: greeting };
  });
}

/** One turn: what the customer said in, what to say back out. `end` means hang up after speaking. */
export function customerSays(callId, saidRaw) {
  return inOrder(callId, async () => {
    let call = getCall(callId);
    if (call?.status !== 'active') return null;
    const said = clean(saidRaw, 1000), state = JSON.parse(call.state);
    let reply;
    if (!said) {
      state.silences = (state.silences ?? 0) + 1;
      reply = state.silences < 3 ? { text: 'হ্যালো, আমার কথা শুনতে পাচ্ছেন?' } : { text: 'কথা শোনা যাচ্ছে না, পরে আবার কল করব। ধন্যবাদ।', end: true };
    } else {
      state.silences = 0;
      say(call.id, 'customer', said);
      update('calls', call.id, { active_at: Date.now() });
      notify(call.store_id);
      reply = await agents[call.engine].reply({ state, orderId: call.order_id, said });
      if (reply.failed) {
        state.failures = (state.failures ?? 0) + 1;
        reply = state.failures < 2 ? { text: 'দুঃখিত, ঠিক শুনতে পাইনি। আরেকবার বলবেন?' }
          : { text: 'দুঃখিত, লাইনে সমস্যা হচ্ছে। দোকান থেকে আপনার সাথে যোগাযোগ করা হবে।', outcome: { type: 'review', note: 'এআই উত্তর দিতে পারেনি' } };
      } else state.failures = 0;
    }
    say(call.id, 'agent', reply.text);
    update('calls', call.id, { state: JSON.stringify(state), active_at: Date.now() });

    call = getCall(callId); // the customer may have hung up while the reply was being written
    if (reply.outcome) settle(call, reply.outcome);
    const end = Boolean(reply.outcome || reply.end);
    if (end) endCall(callId, 'completed');
    notify(call.store_id);
    return { text: reply.text, end };
  });
}

function settle(call, outcome) {
  const order = getOrder(call.order_id);
  // The merchant may have decided by hand during the call; that decision wins.
  if (order.status !== 'calling') return;
  update('calls', call.id, { outcome: outcome.type });
  if (outcome.type !== 'callback') return setStatus(order, outcome.type, outcome.note ?? '');
  const { n } = one("SELECT COUNT(*) AS n FROM calls WHERE order_id = ? AND outcome = 'callback'", order.id);
  if (n > 3) return setStatus(order, 'review', 'কাস্টমার বারবার পরে কল করতে বলেছেন');
  transaction(() => queueCall(getStore(order.store_id), order.id, Date.now() + outcome.minutes * 60_000, call.attempt));
  setStatus(order, 'waiting', 'কাস্টমার পরে কল করতে বলেছেন');
}

/** Closes a call for any reason, once. result: completed | no_answer | failed */
export function endCall(callId, result) {
  const call = getCall(callId);
  if (!call || !isOpen(call)) return;
  update('calls', call.id, { status: result, ended_at: Date.now() });
  const order = getOrder(call.order_id);
  if (order.status === 'calling') {
    const talked = call.status === 'active', store = getStore(call.store_id);
    const attempts = order.source === 'call_request' ? 1 : store.max_attempts; // that site retries by itself
    if (call.direction === 'inbound') setStatus(order, 'review', 'কাস্টমার ফোন করেছিলেন, অর্ডার শেষ হয়নি');
    else if (call.attempt < attempts) {
      queueCall(store, order.id, Date.now() + store.retry_minutes * 60_000, call.attempt + 1);
      setStatus(order, 'waiting', talked ? 'কথা শেষ হওয়ার আগে কেটে গেছে, আবার কল যাবে' : 'ফোন ধরেনি, আবার কল যাবে');
    } else if (talked) setStatus(order, 'review', 'কথা শেষ হওয়ার আগে কেটে গেছে');
    else if (result === 'failed') setStatus(order, 'review', 'কল পাঠানো যায়নি');
    else setStatus(order, 'no_answer');
  }
  notify(call.store_id);
}

/** A customer calls the shop. Creates an empty order that the conversation fills in. */
export function startInbound(store, phoneRaw, mode, providerId = null) {
  const now = Date.now(), orderId = newId('ord'), callId = newId('call');
  transaction(() => {
    insertOrder(store.id, { id: orderId, source: 'phone', phone: normalizePhone(phoneRaw) || clean(phoneRaw, 40), items: [], total: 0, status: 'calling' }, now);
    insert('calls', {
      id: callId, store_id: store.id, order_id: orderId, direction: 'inbound', mode, attempt: 1,
      status: 'ringing', provider_id: providerId, due_at: now, dialed_at: now, active_at: now, created_at: now,
    });
  });
  notify(store.id);
  return callId;
}

/** Closes calls that never got an answer, or whose other side went away. */
export function sweep(now = Date.now()) {
  for (const c of all("SELECT * FROM calls WHERE status IN ('ringing','active')")) {
    const quiet = now - c.active_at;
    // Twilio reports its own endings; the longer limit only covers a lost report.
    const limit = c.mode === 'live' ? 15 * 60_000 : c.status === 'ringing' ? config.ringTimeoutMs : config.idleTimeoutMs;
    if (quiet < limit) continue;
    if (c.mode === 'live' && c.provider_id) hangUp(c.provider_id).catch((e) => console.error('[twilio] hang up failed', e.message));
    endCall(c.id, c.status === 'active' ? 'completed' : 'no_answer');
  }
}
