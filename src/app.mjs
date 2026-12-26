import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.mjs';
import { Store } from './db.mjs';
import { renderLegalPage } from './routes/legalPages.mjs';
import { ContextDevClient } from './services/contextDev.mjs';
import { CREEM_PRODUCTS, CreemClient, processCreemWebhook } from './services/creem.mjs';
import { MonitorEngine } from './services/monitorEngine.mjs';
import {
  buildBattlecardCsv,
  buildBattlecardMarkdown,
  buildMarkdownDossier,
} from './utils/extractor.mjs';
import { validatePublicUrl } from './utils/ssrf.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function readRawBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Request payload too large.');
        err.status = 413;
        req.destroy();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (raw.length === 0) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    const err = new Error('Invalid JSON request body.');
    err.status = 400;
    throw err;
  }
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  setSecurityHeaders(res);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  const buf = Buffer.from(text, 'utf8');
  setSecurityHeaders(res);
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': buf.length,
    ...extraHeaders,
  });
  res.end(buf);
}

function resolveRequestBaseUrl(req, configuredBaseUrl) {
  if (configuredBaseUrl && !configuredBaseUrl.includes('localhost')) {
    return configuredBaseUrl;
  }
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (host) {
    return `${proto}://${host}`;
  }
  return configuredBaseUrl;
}

function extractWorkspaceId(req, urlObj, body = null) {
  return (
    req.headers['x-workspace-id'] ||
    body?.workspaceId ||
    urlObj.searchParams.get('workspaceId') ||
    ''
  );
}

export function createApp({
  configOverrides = {},
  dbPath = null,
  contextClient = null,
  creemClient = null,
  resolveDns = true,
  fetchImpl = fetch,
} = {}) {
  const config = loadConfig(configOverrides);
  const resolvedDbPath = dbPath || path.join(config.dataDir, 'rivalpulse.db');
  const store = new Store(resolvedDbPath);

  const context =
    contextClient ||
    new ContextDevClient({
      apiKey: config.contextDev.apiKey,
      apiBase: config.contextDev.apiBase,
      fetchImpl,
    });

  const creem =
    creemClient ||
    new CreemClient({
      apiKey: config.creem.apiKey,
      apiBase: config.creem.apiBase,
      paymentLinks: config.creem.paymentLinks,
      fetchImpl,
    });

  const monitorEngine = new MonitorEngine({
    store,
    contextClient: context,
    config,
    fetchImpl,
    resolveDns,
  });

  async function handleRequest(req, res) {
    const method = req.method || 'GET';
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname;

    try {
      // 1. Health Check
      if (method === 'GET' && pathname === '/health') {
        return sendJson(res, 200, {
          ok: true,
          service: 'rivalpulse',
          version: '1.0.0',
          contextDevMode: context.mode,
          creemMode: creem.mode,
          timestamp: new Date().toISOString(),
        });
      }

      // 2. Public Runtime Config (no secrets!)
      if (method === 'GET' && pathname === '/api/config') {
        const checkoutEnabled =
          creem.hasApiKey ||
          Boolean(config.creem.paymentLinks.launch_pass) ||
          Boolean(config.creem.paymentLinks.pro_monthly);

        return sendJson(res, 200, {
          appName: config.appName,
          supportEmail: config.supportEmail,
          contextDevMode: context.mode,
          hasContextApiKey: context.hasApiKey,
          creemMode: creem.mode,
          creemCheckoutEnabled: checkoutEnabled,
          limits: config.limits,
          plans: {
            launch_pass: {
              externalId: CREEM_PRODUCTS.launch_pass.external_id,
              name: CREEM_PRODUCTS.launch_pass.name,
              priceCents: CREEM_PRODUCTS.launch_pass.price,
              currency: CREEM_PRODUCTS.launch_pass.currency,
              billingType: 'onetime',
            },
            pro_monthly: {
              externalId: CREEM_PRODUCTS.pro_monthly.external_id,
              name: CREEM_PRODUCTS.pro_monthly.name,
              priceCents: CREEM_PRODUCTS.pro_monthly.price,
              currency: CREEM_PRODUCTS.pro_monthly.currency,
              billingType: 'recurring',
              billingPeriod: 'every-month',
            },
          },
        });
      }

      // 3. Creem Webhook Handler (MUST read raw Buffer BEFORE JSON parsing!)
      if (method === 'POST' && pathname === '/api/webhooks/creem') {
        const rawBody = await readRawBody(req);
        const signature = req.headers['creem-signature'];
        const result = processCreemWebhook({
          rawBody,
          signature: Array.isArray(signature) ? signature[0] : signature,
          secret: config.creem.webhookSecret,
          store,
        });
        return sendJson(res, 200, result);
      }

      // 4. Workspace state + audits + watchlist
      if (method === 'GET' && pathname === '/api/workspace') {
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj));
        return sendJson(res, 200, {
          workspace: ws,
          quota: monitorEngine.getQuota(ws),
          audits: store.listAudits(ws.id, 12),
          watchlist: store.listWatchlist(ws.id),
        });
      }

      // 5. Instant Live Competitor Audit (Context.dev)
      if (method === 'POST' && pathname === '/api/audit') {
        const body = await readJsonBody(req);
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj, body));
        const safeTarget = await validatePublicUrl(body.url, { resolveDns });
        const auditData = await context.runCompetitorAudit(safeTarget, {
          discoverPricing: body.discoverPricing !== false,
          resolveDns,
        });
        const saved = store.saveAudit(ws.id, auditData);
        const markdown = buildMarkdownDossier(saved);

        return sendJson(res, 200, {
          workspace: ws,
          audit: saved,
          markdown,
        });
      }

      // 6. Single Audit Export (Markdown or JSON)
      const auditExportMatch = pathname.match(/^\/api\/audits\/([a-zA-Z0-9_-]+)\/export$/);
      if (method === 'GET' && auditExportMatch) {
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj));
        const audit = store.getAudit(ws.id, auditExportMatch[1]);
        if (!audit) {
          return sendJson(res, 404, { error: 'Audit not found.' });
        }
        const format = (urlObj.searchParams.get('format') || 'markdown').toLowerCase();
        const safeDomain = audit.domain.replace(/[^a-z0-9.-]/gi, '_');

        if (format === 'json') {
          return sendText(
            res,
            200,
            JSON.stringify(audit, null, 2),
            'application/json; charset=utf-8',
            { 'Content-Disposition': `attachment; filename="rivalpulse-${safeDomain}.json"` }
          );
        }

        const md = buildMarkdownDossier(audit);
        return sendText(res, 200, md, 'text/markdown; charset=utf-8', {
          'Content-Disposition': `attachment; filename="rivalpulse-${safeDomain}-dossier.md"`,
        });
      }

      // 7. Side-by-Side Battlecard Export (Pro / Launch Pass feature)
      if (method === 'POST' && pathname === '/api/battlecard/export') {
        const body = await readJsonBody(req);
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj, body));
        if (!ws.isPaid) {
          return sendJson(res, 402, {
            error:
              'Battlecard Markdown & CSV export is included with Launch Pass ($9 one-time) or Pro ($19/mo).',
            code: 'PLAN_REQUIRED',
          });
        }

        const allAudits = store.listAudits(ws.id, 20);
        const selected =
          Array.isArray(body.auditIds) && body.auditIds.length > 0
            ? allAudits.filter((a) => body.auditIds.includes(a.id))
            : allAudits.slice(0, 6);

        if (selected.length === 0) {
          return sendJson(res, 400, { error: 'Run at least one competitor audit before exporting.' });
        }

        const format = (body.format || 'markdown').toLowerCase();
        if (format === 'csv') {
          const csv = buildBattlecardCsv(selected);
          return sendText(res, 200, csv, 'text/csv; charset=utf-8', {
            'Content-Disposition': 'attachment; filename="rivalpulse-battlecard.csv"',
          });
        }

        const md = buildBattlecardMarkdown(selected);
        return sendText(res, 200, md, 'text/markdown; charset=utf-8', {
          'Content-Disposition': 'attachment; filename="rivalpulse-battlecard.md"',
        });
      }

      // 8. Watchlist CRUD & Live Re-scan
      if (method === 'GET' && pathname === '/api/watchlist') {
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj));
        return sendJson(res, 200, {
          watchlist: store.listWatchlist(ws.id),
          quota: monitorEngine.getQuota(ws),
        });
      }

      if (method === 'POST' && pathname === '/api/watchlist') {
        const body = await readJsonBody(req);
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj, body));
        const result = await monitorEngine.addCompetitorWatch(ws, {
          url: body.url,
          name: body.name,
          frequencyHours: body.frequencyHours,
          syncContextMonitor: Boolean(body.syncContextMonitor),
        });
        return sendJson(res, 201, {
          ...result,
          quota: monitorEngine.getQuota(ws),
        });
      }

      const scanMatch = pathname.match(/^\/api\/watchlist\/([a-zA-Z0-9_-]+)\/scan$/);
      if (method === 'POST' && scanMatch) {
        const body = await readJsonBody(req);
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj, body));
        const result = await monitorEngine.scanWatchItem(ws, scanMatch[1], { sendAlert: true });
        return sendJson(res, 200, result);
      }

      const snapshotsMatch = pathname.match(/^\/api\/watchlist\/([a-zA-Z0-9_-]+)\/snapshots$/);
      if (method === 'GET' && snapshotsMatch) {
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj));
        const item = store.getWatchItem(ws.id, snapshotsMatch[1]);
        if (!item) {
          return sendJson(res, 404, { error: 'Watchlist item not found.' });
        }
        const all = store.listSnapshots(item.id, 25);
        const visible = ws.isPaid ? all : all.slice(0, 2);
        return sendJson(res, 200, {
          watch: item,
          snapshots: visible,
          totalSnapshots: all.length,
          historyLocked: !ws.isPaid && all.length > 2,
        });
      }

      const watchDeleteMatch = pathname.match(/^\/api\/watchlist\/([a-zA-Z0-9_-]+)$/);
      if (method === 'DELETE' && watchDeleteMatch) {
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj));
        const existing = store.getWatchItem(ws.id, watchDeleteMatch[1]);
        if (!existing) {
          return sendJson(res, 404, { error: 'Watchlist item not found.' });
        }
        if (existing.contextMonitorId && context.hasApiKey) {
          await context.deleteMonitor(existing.contextMonitorId).catch(() => {});
        }
        store.deleteWatchItem(ws.id, existing.id);
        return sendJson(res, 200, {
          deleted: true,
          id: existing.id,
          quota: monitorEngine.getQuota(ws),
        });
      }

      // 9. Workspace Webhook Alerts Configuration (Paid feature, SSRF-protected)
      if (method === 'PUT' && pathname === '/api/workspace/webhook') {
        const body = await readJsonBody(req);
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj, body));
        if (!ws.isPaid) {
          return sendJson(res, 402, {
            error:
              'Automated Slack, Discord, and JSON webhook alerts require Launch Pass ($9) or Pro ($19/mo).',
            code: 'PLAN_REQUIRED',
          });
        }
        const rawUrl = (body.webhookUrl || '').trim();
        let validatedUrl = null;
        if (rawUrl) {
          const safe = await validatePublicUrl(rawUrl, { resolveDns });
          validatedUrl = safe.url;
        }
        const updated = store.updateWorkspaceWebhook(ws.id, validatedUrl);
        return sendJson(res, 200, { workspace: updated });
      }

      if (method === 'POST' && pathname === '/api/workspace/webhook/test') {
        const body = await readJsonBody(req);
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj, body));
        if (!ws.isPaid) {
          return sendJson(res, 402, {
            error: 'Webhook alerts require Launch Pass ($9) or Pro ($19/mo).',
            code: 'PLAN_REQUIRED',
          });
        }
        const targetWebhook = (body.webhookUrl || ws.webhookUrl || '').trim();
        if (!targetWebhook) {
          return sendJson(res, 400, { error: 'Configure a webhook URL first.' });
        }
        const delivery = await monitorEngine.dispatchWebhookAlert(targetWebhook, {
          watch: { name: 'RivalPulse Workspace', domain: 'rivalpulse.app', url: config.baseUrl },
          snapshot: null,
          diff: { severity: 'test', summary: 'Test alert delivery' },
          isTest: true,
        });
        return sendJson(res, delivery.ok ? 200 : 502, { delivery });
      }

      // 10. Creem Checkout & Billing Portal
      if (method === 'POST' && pathname === '/api/billing/checkout') {
        const body = await readJsonBody(req);
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj, body));
        const checkout = await creem.createCheckout({
          plan: body.plan,
          workspaceId: ws.id,
          email: body.email || ws.customerEmail || '',
          discountCode: body.discountCode || '',
          baseUrl: resolveRequestBaseUrl(req, config.baseUrl),
        });
        return sendJson(res, 200, {
          workspaceId: ws.id,
          ...checkout,
        });
      }

      if (method === 'POST' && pathname === '/api/billing/portal') {
        const body = await readJsonBody(req);
        const ws = store.ensureWorkspace(extractWorkspaceId(req, urlObj, body));
        if (!ws.creemCustomerId) {
          return sendJson(res, 400, {
            error:
              'No Creem billing profile is linked to this workspace yet. Complete a checkout first or contact support for receipt assistance.',
          });
        }
        const portal = await creem.createCustomerPortal({
          customerId: ws.creemCustomerId,
          subscriptionId: ws.creemSubscriptionId,
        });
        return sendJson(res, 200, portal);
      }

      // 11. Creem-Compliant Legal & Support Pages
      if (method === 'GET' && ['/terms', '/privacy', '/refund', '/contact'].includes(pathname)) {
        const html = renderLegalPage(pathname, { supportEmail: config.supportEmail });
        return sendText(res, 200, html, 'text/html; charset=utf-8');
      }

      // 12. Static Frontend Assets (`public/`)
      if (method === 'GET' || method === 'HEAD') {
        const requested = pathname === '/' ? '/index.html' : pathname;
        let decoded;
        try {
          decoded = decodeURIComponent(requested);
        } catch {
          return sendJson(res, 400, { error: 'Invalid path encoding.' });
        }

        const resolvedPath = path.resolve(PUBLIC_DIR, `.${decoded}`);
        if (!resolvedPath.startsWith(PUBLIC_DIR + path.sep) && resolvedPath !== path.join(PUBLIC_DIR, 'index.html')) {
          return sendJson(res, 403, { error: 'Forbidden.' });
        }

        try {
          const stat = await fs.stat(resolvedPath);
          if (stat.isFile()) {
            const ext = path.extname(resolvedPath).toLowerCase();
            const contentType = MIME_TYPES[ext] || 'application/octet-stream';
            const content = await fs.readFile(resolvedPath);
            setSecurityHeaders(res);
            res.writeHead(200, {
              'Content-Type': contentType,
              'Content-Length': content.length,
              'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
            });
            if (method === 'HEAD') {
              res.end();
            } else {
              res.end(content);
            }
            return;
          }
        } catch {
          // Fall through to 404
        }
      }

      return sendJson(res, 404, { error: 'Route not found.' });
    } catch (err) {
      const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 400;
      return sendJson(res, status, {
        error: err.message || 'Request failed.',
        code: err.code || err.errorCode || undefined,
      });
    }
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal server error.' });
      }
      console.error('Unhandled request error:', err?.message || err);
    });
  });

  return {
    server,
    store,
    config,
    context,
    creem,
    monitorEngine,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          store.close();
          resolve();
        });
      }),
  };
}
