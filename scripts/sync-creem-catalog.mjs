#!/usr/bin/env node
/**
 * Idempotent Creem Catalog-as-Code Sync Script for RivalPulse.
 *
 * Reads CREEM_API_KEY from environment, or silently falls back to ~/.creem/sandbox.json
 * when running against the local agent sandbox.
 *
 * SECURITY: NEVER prints, echoes, or logs apiKey or claimToken.
 *
 * Usage:
 *   node scripts/sync-creem-catalog.mjs
 *   node scripts/sync-creem-catalog.mjs --verify-checkout
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { CREEM_PRODUCTS, CreemClient } from '../src/services/creem.mjs';

function resolveApiKeySilently() {
  const cfg = loadConfig();
  if (cfg.creem.apiKey) {
    return { apiKey: cfg.creem.apiKey, source: 'env' };
  }

  const sandboxPath = path.join(os.homedir(), '.creem', 'sandbox.json');
  if (fs.existsSync(sandboxPath)) {
    const raw = fs.readFileSync(sandboxPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed?.apiKey && typeof parsed.apiKey === 'string') {
      return { apiKey: parsed.apiKey.trim(), source: 'sandbox.json' };
    }
  }

  throw new Error(
    'No Creem API key found. Set CREEM_API_KEY in your environment or create ~/.creem/sandbox.json.'
  );
}

async function main() {
  const verifyCheckout = process.argv.includes('--verify-checkout');
  const { apiKey, source } = resolveApiKeySilently();
  const cfg = loadConfig({ CREEM_API_KEY: apiKey });
  const creem = new CreemClient({
    apiKey,
    apiBase: cfg.creem.apiBase,
  });

  console.log(`Creem Catalog Sync — mode=${creem.mode} apiBase=${creem.apiBase} keySource=${source}`);

  let hasPublicBaseUrl = false;
  try {
    const u = new URL(cfg.baseUrl);
    hasPublicBaseUrl =
      (u.protocol === 'https:' || u.protocol === 'http:') &&
      u.hostname !== 'localhost' &&
      u.hostname !== '127.0.0.1' &&
      u.hostname.includes('.');
  } catch {
    hasPublicBaseUrl = false;
  }

  const results = [];
  for (const [planKey, spec] of Object.entries(CREEM_PRODUCTS)) {
    const upserted = await creem.upsertProduct({
      ...spec,
      ...(hasPublicBaseUrl
        ? { default_success_url: `${cfg.baseUrl}/?checkout=success&plan=${planKey}` }
        : {}),
    });

    const summary = {
      plan: planKey,
      id: upserted.id,
      external_id: upserted.external_id || spec.external_id,
      name: upserted.name,
      price_cents: upserted.price,
      currency: upserted.currency,
      billing_type: upserted.billing_type,
      billing_period: upserted.billing_period || null,
      tax_category: upserted.tax_category,
      write_result: upserted.write_result?.result || 'ok',
    };
    results.push(summary);
    console.log(JSON.stringify(summary));
  }

  if (verifyCheckout) {
    if (creem.mode !== 'test') {
      throw new Error('--verify-checkout is only permitted in Creem test mode.');
    }
    const checkout = await creem.createCheckout({
      plan: 'launch_pass',
      workspaceId: 'ws_smoke_verify',
      baseUrl: cfg.baseUrl,
    });
    console.log(
      JSON.stringify({
        verification: 'test_checkout_created',
        mode: checkout.mode,
        productExternalId: checkout.productExternalId,
        checkoutId: checkout.checkoutId,
        checkoutUrl: checkout.checkoutUrl,
      })
    );
  }
}

main().catch((err) => {
  console.error(`Creem sync failed: ${err.message}${err.traceId ? ` (trace_id=${err.traceId})` : ''}`);
  process.exit(1);
});
