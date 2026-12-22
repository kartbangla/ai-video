import { existsSync } from 'node:fs';
if (process.env.NODE_ENV !== 'test' && existsSync('.env')) process.loadEnvFile('.env');

const env = process.env;
const port = Number(env.PORT) || 3000;

export const config = {
  brand: 'হ্যালোঅর্ডার',
  port,
  production: env.NODE_ENV === 'production',
  baseUrl: (env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  dbPath: env.DATABASE_PATH || 'data/app.db',
  trustProxy: env.TRUST_PROXY === '1',
  ai: {
    apiKey: env.ANTHROPIC_API_KEY || '',
    model: env.AI_MODEL || 'claude-opus-5-6',
    effort: env.AI_EFFORT || 'low',
    // Twilio drops a webhook after 15s, so a whole turn has to finish before that.
    turnBudgetMs: 12_000,
  },
  twilio: {
    sid: env.TWILIO_ACCOUNT_SID || '',
    token: env.TWILIO_AUTH_TOKEN || '',
    from: env.TWILIO_FROM_NUMBER || '',
    voice: env.TWILIO_VOICE || 'Google.bn-IN-Wavenet-A',
    sayLanguage: env.TWILIO_SAY_LANGUAGE || 'bn-IN',
    listenLanguage: env.TWILIO_LISTEN_LANGUAGE || 'bn-BD',
  },
  maxDailyLiveCalls: Number(env.MAX_DAILY_LIVE_CALLS) || 200,
  ringTimeoutMs: 30_000,
  idleTimeoutMs: 3 * 60_000,
};

export const aiReady = () => Boolean(config.ai.apiKey);
export const twilioReady = () => Boolean(config.twilio.sid && config.twilio.token && config.twilio.from);
