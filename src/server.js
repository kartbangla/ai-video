import express from 'express';
import { fileURLToPath } from 'node:url';
import { config, aiReady, twilioReady } from './config.js';
import { startScheduler } from './engine/scheduler.js';
import { intakeRoutes } from './web/intake.js';
import { voiceRoutes } from './web/voice.js';
import { publicRoutes, notFoundPage } from './web/public.js';
import { appRoutes } from './web/app.js';

export const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({
    'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin',
  });
  next();
});
const dir = (p) => fileURLToPath(new URL(p, import.meta.url));
app.use('/fonts', express.static(dir('../node_modules/@fontsource-variable/anek-bangla/files'), { maxAge: '30d' }));
app.use(express.static(dir('../public')));
app.get('/healthz', (req, res) => res.json({ ok: true }));
// These read their own bodies: WooCommerce's signature covers the raw bytes.
app.use(intakeRoutes, voiceRoutes);
app.use(express.urlencoded({ extended: false, limit: '50kb' }), express.json({ limit: '50kb' }));
app.use(publicRoutes, appRoutes);
app.use((req, res) => res.status(404).send(notFoundPage()));
app.use((err, req, res, next) => {
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err);
  if (res.headersSent) return next(err);
  return res.status(status).send(status === 500 ? 'কিছু একটা সমস্যা হয়েছে, আবার চেষ্টা করুন' : 'অনুরোধটি ঠিক নেই');
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const stop = startScheduler();
  const server = app.listen(config.port, () => console.log(`${config.baseUrl}  AI: ${aiReady() ? config.ai.model : 'scripted dialogue'}  phone: ${twilioReady() ? 'Twilio' : 'browser only'}`));
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { stop(); server.close(() => process.exit(0)); server.closeAllConnections(); });
}
