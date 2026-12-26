import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBattlecardCsv,
  buildBattlecardMarkdown,
  buildMarkdownDossier,
  computeSnapshotDiff,
  extractCompetitorIntelligence,
  extractPositioning,
  extractPricingTiers,
} from '../src/utils/extractor.mjs';

const SAMPLE_PRICING_V1 = `
# Ship faster with Acme Cloud
The developer platform for modern engineering teams.

[Start for free](https://acme.example/signup) [Book a demo](https://acme.example/demo)

Trusted by 12,000+ teams worldwide with SOC 2 Type II compliance.

## Pricing

### Free
$0 / month
- Up to 3 projects
- Community support

### Pro
$19 / user / month billed monthly
- Unlimited projects
- Priority support
- Audit logs

### Enterprise
Custom pricing — Contact sales
- Dedicated VPC deployment
- 99.99% uptime SLA
`;

const SAMPLE_PRICING_V2 = `
# Ship 10x faster with Acme AI Cloud
The autonomous platform for enterprise engineering teams.

[Get started](https://acme.example/signup)

## Pricing

### Free
$0 / month
- Up to 3 projects

### Pro
$24 / user / month billed monthly
- Unlimited projects
- Priority support
- AI Copilot included

### Scale
$99 / month
- Dedicated runners

### Enterprise
Custom pricing — Contact sales
`;

test('extractPricingTiers parses explicit prices accurately and keeps custom prices null (never $0)', () => {
  const tiers = extractPricingTiers(SAMPLE_PRICING_V1, {
    sourceUrl: 'https://acme.example/pricing',
    observedAt: '2026-12-26T00:00:00.000Z',
  });

  assert.equal(tiers.length, 3);

  const free = tiers.find((t) => t.plan === 'Free');
  assert.equal(free.amount, 0);
  assert.equal(free.currency, 'USD');

  const pro = tiers.find((t) => t.plan === 'Pro');
  assert.equal(pro.amount, 19);
  assert.equal(pro.currency, 'USD');
  assert.equal(pro.unit, 'per user');
  assert.equal(pro.billingBasis, 'monthly');
  assert.ok(pro.highlights.includes('Unlimited projects'));

  const enterprise = tiers.find((t) => t.plan === 'Enterprise');
  assert.equal(enterprise.amount, null, 'Custom/Enterprise tier must keep amount null, not 0');
  assert.equal(enterprise.billingBasis, 'custom');
  assert.match(enterprise.displayPrice, /Custom/i);
});

test('extractPositioning captures headline, subheadline, CTAs, and proof signals', () => {
  const pos = extractPositioning(SAMPLE_PRICING_V1);
  assert.equal(pos.headline, 'Ship faster with Acme Cloud');
  assert.match(pos.subheadline, /modern engineering teams/);
  assert.ok(pos.ctas.includes('Start for free'));
  assert.ok(pos.ctas.includes('Book a demo'));
  assert.ok(pos.proofSignals.some((s) => /SOC 2/i.test(s)));
});

test('computeSnapshotDiff detects pricing hikes, new tiers, and headline shifts', () => {
  const v1 = extractCompetitorIntelligence({
    domain: 'acme.example',
    url: 'https://acme.example/pricing',
    pricingUrl: 'https://acme.example/pricing',
    pricingMarkdown: SAMPLE_PRICING_V1,
    observedAt: '2026-12-25T00:00:00.000Z',
  });
  const v2 = extractCompetitorIntelligence({
    domain: 'acme.example',
    url: 'https://acme.example/pricing',
    pricingUrl: 'https://acme.example/pricing',
    pricingMarkdown: SAMPLE_PRICING_V2,
    observedAt: '2026-12-26T00:00:00.000Z',
  });

  const diff = computeSnapshotDiff(v1, v2);
  assert.equal(diff.hasChanges, true);
  assert.equal(diff.severity, 'pricing_alert');
  assert.equal(diff.pricingChanges.modified.length, 1);
  assert.equal(diff.pricingChanges.modified[0].plan, 'Pro');
  assert.equal(diff.pricingChanges.modified[0].previousAmount, 19);
  assert.equal(diff.pricingChanges.modified[0].currentAmount, 24);
  assert.equal(diff.pricingChanges.modified[0].delta, 5);

  assert.equal(diff.pricingChanges.added.length, 1);
  assert.equal(diff.pricingChanges.added[0].plan, 'Scale');

  assert.ok(diff.positioningChanges.some((c) => c.field === 'headline'));
  assert.ok(diff.addedLines.length > 0);
  assert.ok(diff.removedLines.length > 0);
  assert.match(diff.summary, /Pro/);
});

test('Markdown Dossier and Battlecard Markdown/CSV exports include sourced facts and analysis', () => {
  const audit = extractCompetitorIntelligence({
    domain: 'acme.example',
    url: 'https://acme.example',
    pricingUrl: 'https://acme.example/pricing',
    homepageMarkdown: SAMPLE_PRICING_V1,
    pricingMarkdown: SAMPLE_PRICING_V1,
    searchResults: [
      {
        title: 'Acme launches v3',
        url: 'https://acme.example/changelog/v3',
        description: 'Major speed boost',
        published_at: '2026-12-20T00:00:00.000Z',
      },
    ],
  });

  const md = buildMarkdownDossier(audit);
  assert.match(md, /Competitor Intelligence Dossier/);
  assert.match(md, /\| Pro \|/);
  assert.match(md, /Automated Competitive Analysis/);
  assert.match(md, /Acme launches v3/);

  const battleMd = buildBattlecardMarkdown([audit]);
  assert.match(battleMd, /RivalPulse Competitive Battlecard/);
  assert.match(battleMd, /acme\.example/);

  const csv = buildBattlecardCsv([audit]);
  const rows = csv.split('\n');
  assert.equal(rows.length, 2);
  assert.match(rows[0], /^Domain,Brand Name,Observed At/);
  assert.match(rows[1], /acme\.example/);
});
