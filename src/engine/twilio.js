import { config } from '../config.js';
import { hmac, safeEqual } from '../util.js';

const { twilio } = config;
const api = async (path, form) => {
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilio.sid}/${path}`, {
    method: 'POST', body: new URLSearchParams(form), signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Basic ${Buffer.from(`${twilio.sid}:${twilio.token}`).toString('base64')}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Twilio ${res.status}: ${data.message ?? ''}`);
  return data;
};
const hook = (name, callId) => `${config.baseUrl}/voice/twilio/${name}?call=${callId}`;

export const placeCall = async (callId, to) => (await api('Calls.json', {
  To: to, From: twilio.from, Url: hook('answer', callId), StatusCallback: hook('status', callId), Timeout: '30',
})).sid;
export const hangUp = (sid) => api(`Calls/${encodeURIComponent(sid)}.json`, { Status: 'completed' });

export function validSignature(req) {
  const params = Object.keys(req.body ?? {}).sort().map((k) => k + req.body[k]).join('');
  return safeEqual(req.get('x-twilio-signature'), hmac('sha1', twilio.token, config.baseUrl + req.originalUrl + params, 'base64'));
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const speak = (text) => `<Say voice="${esc(twilio.voice)}" language="${esc(twilio.sayLanguage)}">${esc(text)}</Say>`;
/** Speaks, then listens, or hangs up when the conversation is over. */
export const twiml = (callId, reply) => `<?xml version="1.0" encoding="UTF-8"?><Response>${
  !reply ? '<Hangup/>'
    : reply.end ? `${speak(reply.text)}<Hangup/>`
      : `<Gather input="speech" language="${esc(twilio.listenLanguage)}" speechTimeout="auto" timeout="6" actionOnEmptyResult="true" method="POST" action="${esc(hook('turn', callId))}">${speak(reply.text)}</Gather>`
}</Response>`;
