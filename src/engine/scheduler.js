import { dialDue, sweep } from './calls.js';
import { deliverDue } from './webhooks.js';
import { run } from '../db.js';

const guard = (name, fn) => {
  let busy = false;
  return async () => {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (e) { console.error(`[${name}]`, e); } finally { busy = false; }
  };
};

/** The queue lives in the database, so a restart does not lose a waiting call. */
export function startScheduler() {
  const timers = [
    // Not guarded: a slow dial must not hold up the next one, and dialling claims each call first.
    setInterval(() => dialDue().catch((e) => console.error('[dial]', e)), 250),
    setInterval(guard('sweep', sweep), 1000),
    setInterval(guard('webhooks', deliverDue), 1000),
    setInterval(guard('sessions', () => run('DELETE FROM sessions WHERE expires_at < ?', Date.now())), 3_600_000),
  ];
  return () => timers.forEach(clearInterval);
}
