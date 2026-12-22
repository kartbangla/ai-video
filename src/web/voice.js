import express, { Router } from 'express';
import { one } from '../db.js';
import { twilioReady } from '../config.js';
import { twiml, validSignature } from '../engine/twilio.js';
import { answer, customerSays, endCall, getCall, startInbound } from '../engine/calls.js';

/** Twilio's side of a live call. Every request must carry Twilio's signature. */
export const voiceRoutes = Router();
voiceRoutes.use('/voice/twilio', express.urlencoded({ extended: false }), (req, res, next) =>
  (twilioReady() && validSignature(req) ? next() : res.status(403).end()));

const send = (res, callId, reply) => res.type('text/xml').send(twiml(callId, reply));
const live = (req) => { const c = getCall(String(req.query.call)); return c?.mode === 'live' ? c.id : null; };

voiceRoutes.post('/voice/twilio/answer', async (req, res) => { const id = live(req); send(res, id, id && await answer(id)); });
voiceRoutes.post('/voice/twilio/turn', async (req, res) => { const id = live(req); send(res, id, id && await customerSays(id, req.body.SpeechResult)); });
voiceRoutes.post('/voice/twilio/status', (req, res) => {
  const id = live(req), s = req.body.CallStatus;
  if (id) endCall(id, s === 'completed' ? 'completed' : s === 'busy' || s === 'no-answer' ? 'no_answer' : 'failed');
  res.status(204).end();
});
voiceRoutes.post('/voice/twilio/inbound', async (req, res) => {
  const store = one('SELECT * FROM stores WHERE inbound_number = ? AND live_approved = 1', req.body.To ?? '');
  if (!store) return send(res, null, null);
  const id = startInbound(store, req.body.From, 'live', req.body.CallSid);
  return send(res, id, await answer(id));
});
