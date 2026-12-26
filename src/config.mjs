import fs from 'node:fs';
import path from 'node:path';

/**
 * Lightweight .env loader for local development.
 * Never overwrites existing process.env variables and never logs secret values.
 */
function loadDotEnvIfPresent(cwd = process.cwd()) {
  const envPath = path.join(cwd, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore unreadable .env files silently
  }
}

loadDotEnvIfPresent();

export function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  const port = Number.parseInt(env.PORT || '8080', 10) || 8080;
  const baseUrl = (env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  const contextApiKey = (env.CONTEXT_DEV_API_KEY || env.CONTEXT_API_KEY || '').trim();
  const creemApiKey = (env.CREEM_API_KEY || '').trim();
  const creemMode = creemApiKey
    ? creemApiKey.startsWith('creem_test_')
      ? 'test'
      : 'live'
    : 'unconfigured';
  const creemApiBase = (
    env.CREEM_API_BASE ||
    (creemMode === 'test' ? 'https://test-api.creem.io' : 'https://api.creem.io')
  ).replace(/\/+$/, '');

  return {
    port,
    baseUrl,
    dataDir: path.resolve(env.DATA_DIR || './data'),
    supportEmail: (env.SUPPORT_EMAIL || 'support@rivalpulse.app').trim(),
    appName: 'RivalPulse',
    contextDev: {
      apiKey: contextApiKey,
      apiBase: (env.CONTEXT_DEV_API_BASE || 'https://api.context.dev/v1').replace(/\/+$/, ''),
      mode: contextApiKey ? 'authenticated' : 'keyless',
    },
    creem: {
      apiKey: creemApiKey,
      apiBase: creemApiBase,
      mode: creemMode,
      webhookSecret: (env.CREEM_WEBHOOK_SECRET || '').trim(),
      paymentLinks: {
        launch_pass: (env.CREEM_LINK_LAUNCH_PASS || '').trim(),
        pro_monthly: (env.CREEM_LINK_PRO_MONTHLY || '').trim(),
      },
    },
    limits: {
      freeWatchlistMax: 1,
      paidWatchlistMax: 50,
    },
  };
}
