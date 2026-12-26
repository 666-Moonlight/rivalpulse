import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { createApp } from '../src/app.mjs';

const WEBHOOK_SECRET = 'whsec_integration_test_99999';

function createMockContextClient() {
  let scanCount = 0;
  return {
    hasApiKey: false,
    mode: 'keyless',
    async scrapePage(url) {
      scanCount += 1;
      const price = scanCount === 1 ? 12 : 18;
      return {
        ok: true,
        finalUrl: url,
        markdown: `# Competitor Headline v${scanCount}\nFast team tool.\n\n### Free\n$0/mo\n\n### Pro\n$${price}/user/month\n- Unlimited boards\n`,
        requestId: `req_mock_${scanCount}`,
        creditsConsumed: 0,
      };
    },
    async runCompetitorAudit(validatedTarget) {
      return {
        domain: validatedTarget.domain,
        url: validatedTarget.url,
        pricingUrl: `${validatedTarget.origin}/pricing`,
        observedAt: new Date().toISOString(),
        contentHash: 'abc123',
        contextMeta: { mode: 'keyless', sourceStatus: { primaryScrape: 'ok', search: 'ok' } },
        brand: { source: 'derived-keyless', name: 'Linear', domain: validatedTarget.domain, colors: { palette: [] }, fonts: [] },
        pricingTiers: [
          {
            plan: 'Free',
            amount: 0,
            currency: 'USD',
            billingBasis: 'free',
            unit: null,
            displayPrice: '$0 (Free)',
            highlights: ['Unlimited members'],
            sourceUrl: `${validatedTarget.origin}/pricing`,
            observedAt: new Date().toISOString(),
          },
          {
            plan: 'Pro',
            amount: 12,
            currency: 'USD',
            billingBasis: 'monthly',
            unit: 'per user',
            displayPrice: '$12/user/mo',
            highlights: ['Unlimited issues'],
            sourceUrl: `${validatedTarget.origin}/pricing`,
            observedAt: new Date().toISOString(),
          },
        ],
        positioning: {
          headline: 'Built for speed',
          subheadline: 'Plan and build products.',
          valuePillars: ['Cycles', 'Roadmaps'],
          ctas: ['Start building'],
          proofSignals: ['SOC 2'],
          changelogUrls: [],
        },
        recentSignals: [],
        analysis: {
          disclaimer: 'Automated interpretation.',
          pricingMotion: 'Self-Serve Product-Led Freemium',
          hasFreeTier: true,
          hasEnterpriseSalesMotion: false,
          entryPaidPrice: 12,
          signalVelocity: 'Moderate',
          counterPositioningAngles: ['Offer flat team pricing'],
        },
        markdownExcerpt: '# Built for speed',
      };
    },
  };
}

test('HTTP server routes, legal pages, SSRF guard, free quota, and Creem webhook unlock work end-to-end', async () => {
  const app = createApp({
    dbPath: ':memory:',
    resolveDns: false,
    contextClient: createMockContextClient(),
    configOverrides: {
      SUPPORT_EMAIL: 'help@rivalpulse-test.app',
      CREEM_WEBHOOK_SECRET: WEBHOOK_SECRET,
      CREEM_LINK_LAUNCH_PASS: 'https://creem.io/payment/test_launch',
    },
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Health & Config
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.service, 'rivalpulse');

    const cfg = await fetch(`${base}/api/config`).then((r) => r.json());
    assert.equal(cfg.supportEmail, 'help@rivalpulse-test.app');
    assert.equal(cfg.plans.launch_pass.externalId, 'rivalpulse-launch-pass');
    assert.equal(cfg.plans.launch_pass.priceCents, 900);
    assert.equal(cfg.plans.pro_monthly.externalId, 'rivalpulse-pro-monthly');
    assert.equal(cfg.plans.pro_monthly.priceCents, 1900);

    // 2. Static homepage & Creem compliance legal pages
    const homeRes = await fetch(`${base}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /RivalPulse/);
    assert.match(homeHtml, /Powered by Context\.dev/);

    for (const legalPath of ['/terms', '/privacy', '/refund', '/contact']) {
      const res = await fetch(`${base}${legalPath}`);
      assert.equal(res.status, 200, `${legalPath} should return 200`);
      const html = await res.text();
      assert.match(html, /help@rivalpulse-test\.app/, `${legalPath} must render SUPPORT_EMAIL`);
    }

    // 3. SSRF rejection on /api/audit
    const wsId = 'ws_http_e2e_01';
    const ssrfRes = await fetch(`${base}/api/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-workspace-id': wsId },
      body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/' }),
    });
    assert.equal(ssrfRes.status, 400);

    // 4. Valid audit + Free tier Battlecard export gate (402)
    const auditRes = await fetch(`${base}/api/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-workspace-id': wsId },
      body: JSON.stringify({ url: 'linear.app' }),
    });
    assert.equal(auditRes.status, 200);
    const auditBody = await auditRes.json();
    assert.equal(auditBody.audit.domain, 'linear.app');

    const lockedExport = await fetch(`${base}/api/battlecard/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-workspace-id': wsId },
      body: JSON.stringify({ format: 'csv' }),
    });
    assert.equal(lockedExport.status, 402);

    // 5. Watchlist free limit (1st succeeds, 2nd returns 402)
    const watch1 = await fetch(`${base}/api/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-workspace-id': wsId },
      body: JSON.stringify({ url: 'https://linear.app/pricing' }),
    });
    assert.equal(watch1.status, 201);
    const watch1Data = await watch1.json();

    const watch2 = await fetch(`${base}/api/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-workspace-id': wsId },
      body: JSON.stringify({ url: 'https://vercel.com/pricing' }),
    });
    assert.equal(watch2.status, 402);

    // Re-scan watch 1 -> detects price change $12 -> $18!
    const rescanRes = await fetch(`${base}/api/watchlist/${watch1Data.watch.id}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-workspace-id': wsId },
      body: JSON.stringify({}),
    });
    assert.equal(rescanRes.status, 200);
    const rescanData = await rescanRes.json();
    assert.equal(rescanData.diff.hasChanges, true);
    assert.equal(rescanData.diff.severity, 'pricing_alert');

    // 6. Payment Link fallback checkout when CREEM_API_KEY is unset
    const fallbackCheckout = await fetch(`${base}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-workspace-id': wsId },
      body: JSON.stringify({ plan: 'launch_pass' }),
    });
    assert.equal(fallbackCheckout.status, 200);
    const fallbackData = await fallbackCheckout.json();
    assert.equal(fallbackData.mode, 'payment_link');
    assert.equal(fallbackData.checkoutUrl, 'https://creem.io/payment/test_launch');

    // 7. Signed Creem webhook grants Launch Pass -> unlocks 2nd watchlist item & Battlecard CSV!
    const evtBody = JSON.stringify({
      id: 'evt_http_unlock_1',
      eventType: 'checkout.completed',
      object: {
        id: 'ch_http_1',
        customer: { id: 'cust_http_1', email: 'founder@test.dev' },
        product: { external_id: 'rivalpulse-launch-pass', billing_type: 'onetime' },
        metadata: { workspaceId: wsId, plan: 'launch_pass' },
      },
    });
    const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(evtBody).digest('hex');

    // Wrong signature first
    const badWh = await fetch(`${base}/api/webhooks/creem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'creem-signature': '0'.repeat(64) },
      body: evtBody,
    });
    assert.equal(badWh.status, 401);

    // Valid signature
    const okWh = await fetch(`${base}/api/webhooks/creem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'creem-signature': sig },
      body: evtBody,
    });
    assert.equal(okWh.status, 200);
    const okWhData = await okWh.json();
    assert.equal(okWhData.plan, 'launch_pass');

    // Now 2nd watchlist item AND Battlecard CSV export succeed!
    const watch2Unlocked = await fetch(`${base}/api/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-workspace-id': wsId },
      body: JSON.stringify({ url: 'https://vercel.com/pricing' }),
    });
    assert.equal(watch2Unlocked.status, 201);

    const unlockedCsv = await fetch(`${base}/api/battlecard/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-workspace-id': wsId },
      body: JSON.stringify({ format: 'csv' }),
    });
    assert.equal(unlockedCsv.status, 200);
    const csvText = await unlockedCsv.text();
    assert.match(csvText, /linear\.app/);
  } finally {
    await app.close();
  }
});
