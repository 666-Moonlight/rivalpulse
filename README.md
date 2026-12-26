# RivalPulse — Competitor Pricing, Changelog & Brand Intelligence Radar

> **Live Cloud Run App:** https://rivalpulse-1000106024902.us-west2.run.app  
> **GitHub Repository:** https://github.com/666-Moonlight/rivalpulse

**Built for Context.dev Hackmas 2026 (Track B)** — a high-conversion B2B SaaS application powered by **Context.dev** and monetized globally via **Creem** (Merchant of Record, `tax_category: "saas"`).

## What RivalPulse Does

1. **Instant Live Competitor Audit (`POST /api/audit`)**
   - Enter any public domain or pricing URL (e.g. `linear.app`, `vercel.com/pricing`, `stripe.com/pricing`).
   - Enforces strict SSRF protection (public `http`/`https` domains only; blocks `localhost`, private RFC1918 subnets, cloud metadata endpoints `169.254.169.254`, and DNS rebinding).
   - Queries **Context.dev API**:
     - `POST https://api.context.dev/v1/web/scrape` (Markdown extraction; works keyless and upgrades automatically when `CONTEXT_DEV_API_KEY` is configured)
     - `POST https://api.context.dev/v1/search` (live web signals, changelogs, pricing pages; works keyless and upgrades with API key)
     - `POST https://api.context.dev/v1/brand` (official logos, hex color palette, fonts, company tagline — auto-enabled when `CONTEXT_DEV_API_KEY` is set)
     - `POST https://api.context.dev/v1/monitors` (optional scheduled Cloud Monitor sync when `CONTEXT_DEV_API_KEY` is set)
   - Separates **Sourced Facts** (extracted pricing tiers with source links, positioning headlines, value pillars, CTAs, live signals) from **Automated Analysis** (pricing motion, counter-positioning angles). Unknown/custom prices stay `null` ("Custom / Contact Sales"), never fabricated as `$0`.
   - Exportable as Markdown Dossier, JSON, and multi-competitor Battlecard (Markdown & CSV).

2. **Watchlist & Change Diff Engine (`src/services/monitorEngine.mjs`)**
   - Durable SQLite persistence using Node.js 22 built-in `node:sqlite` (`${DATA_DIR}/rivalpulse.db`, zero native C++ build dependencies).
   - Re-scans watched competitor URLs via Context.dev and computes structured pricing tier deltas (`$12/mo -> $16/mo`), headline shifts, and line-level copy diffs.
   - Dispatches SSRF-validated JSON alerts compatible with **Slack**, **Discord**, and generic automation webhooks.
   - **Free tier:** instant live audits + 1 watched URL. **Launch Pass ($9 one-time) / Pro ($19/mo):** unlimited watchlist (up to 50), full snapshot diff history, multi-competitor Markdown/CSV battlecards, and webhook alerts.

3. **Creem Merchant of Record Monetization (`src/services/creem.mjs`)**
   - **Catalog as code (`external_id`)**:
     - `rivalpulse-launch-pass` — **$9 one-time** (`900` cents, `billing_type: "onetime"`, `tax_category: "saas"`)
     - `rivalpulse-pro-monthly` — **$19/month** (`1900` cents, `billing_type: "recurring"`, `billing_period: "every-month"`, `tax_category: "saas"`)
   - **Dynamic Checkout (`POST /api/billing/checkout`)**: creates hosted Creem Checkout sessions using `product_external_id` (same code in test & live!), automatically routing `creem_test_*` keys to `https://test-api.creem.io` and live `creem_*` keys to `https://api.creem.io`. Supports optional static Payment Link fallback (`CREEM_LINK_LAUNCH_PASS`, `CREEM_LINK_PRO_MONTHLY`).
   - **Verified Webhooks (`POST /api/webhooks/creem`)**: reads raw request body BEFORE JSON parsing, verifies `creem-signature` with HMAC-SHA256 + `crypto.timingSafeEqual`, deduplicates events by `evt_id`, and grants/revokes Pro entitlements across `checkout.completed`, `subscription.active`, `subscription.paid`, `subscription.past_due`, `subscription.expired`, `subscription.paused`, and `refund.created`.
   - **Self-Serve Billing Portal (`POST /api/billing/portal`)**: calls `POST /v1/customers/billing` on click so subscribers can update cards, download invoices, or cancel anytime.
   - **Creem Compliance Pages**: complete, branded `/terms`, `/privacy`, `/refund`, and `/contact` pages displaying `SUPPORT_EMAIL`.

---

## Quick Start (Local Development)

Requires **Node.js 22+** (zero external npm runtime dependencies).

```bash
cp .env.example .env
npm start
# Open http://localhost:8080
```

Run tests:

```bash
npm test            # Offline deterministic unit + HTTP integration test suite
npm run test:live   # Live Context.dev keyless API smoke test (/v1/web/scrape + /v1/search)
npm run test:all    # Full suite including live smoke test
```

Sync Creem catalog (idempotent upsert by `external_id`):

```bash
# Uses CREEM_API_KEY env var, or silently reads ~/.creem/sandbox.json in test mode
npm run creem:sync

# Also verify live test checkout session generation (test mode only)
node scripts/sync-creem-catalog.mjs --verify-checkout
```

---

## Environment Variables (Google Cloud Run Deployment)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PORT` | No | `8080` | HTTP port (`0.0.0.0:$PORT`, matches Cloud Run default) |
| `BASE_URL` | Recommended | Auto-inferred | Public HTTPS URL (e.g. `https://rivalpulse.cloud.run`) used for Creem `success_url` |
| `DATA_DIR` | No | `/app/data` (Docker) / `./data` | Directory for `rivalpulse.db` SQLite store (mount persistent volume or GCS FUSE in multi-instance setups) |
| `SUPPORT_EMAIL` | Recommended | `support@rivalpulse.app` | Branded support email displayed on footer, dashboard, and `/terms`, `/privacy`, `/refund`, `/contact` |
| `CONTEXT_DEV_API_KEY` | Optional | _(keyless mode)_ | Context.dev API key (`Authorization: Bearer`). Leave empty for free keyless scrape+search; set to enable `/v1/brand`, `/v1/web/answers`, news search, and `/v1/monitors` |
| `CREEM_API_KEY` | For Checkout | — | Creem API key (`creem_test_...` for sandbox, `creem_...` for live). Auto-selects API base URL |
| `CREEM_WEBHOOK_SECRET` | For Webhooks | — | Signing secret from Creem **Developers > Webhooks** for `creem-signature` HMAC-SHA256 verification |
| `CREEM_LINK_LAUNCH_PASS` | Optional | — | Static Creem Payment Link fallback for Launch Pass when `CREEM_API_KEY` is unset |
| `CREEM_LINK_PRO_MONTHLY` | Optional | — | Static Creem Payment Link fallback for Pro Monthly when `CREEM_API_KEY` is unset |

### Deploy to Google Cloud Run

```bash
gcloud run deploy rivalpulse \
  --source . \
  --region us-east1 \
  --allow-unauthenticated \
  --set-env-vars "SUPPORT_EMAIL=support@rivalpulse.app,BASE_URL=https://YOUR_SERVICE_URL"
```

Attach `CREEM_API_KEY`, `CREEM_WEBHOOK_SECRET`, and `CONTEXT_DEV_API_KEY` via Cloud Run secrets or environment variables (never commit secrets to git).

---

## Switching Creem from Test Mode to Live Production

1. **Claim your Creem Sandbox** (if started via agent sandbox): open <https://creem.io/claim>, sign in, and paste your claim token from `~/.creem/sandbox.json` (never paste tokens in public chat).
2. **Complete Business Verification (KYC/KYB)**: in Creem Dashboard -> **Balances > Payout Account**, submit your details and live RivalPulse URL (verify `/terms`, `/privacy`, `/refund`, `/contact` and `SUPPORT_EMAIL` are live first).
3. **Run Catalog Sync with your Live Key**:
   ```bash
   CREEM_API_KEY="creem_live_..." BASE_URL="https://YOUR_LIVE_DOMAIN" npm run creem:sync
   ```
   Because both products use `external_id` (`rivalpulse-launch-pass` and `rivalpulse-pro-monthly`), your live store gets identical product keys with zero code changes!
4. **Register Production Webhook**: in Creem Live Dashboard -> **Developers > Webhooks**, register:
   - URL: `https://YOUR_LIVE_DOMAIN/api/webhooks/creem`
   - Events: `checkout.completed`, `subscription.active`, `subscription.paid`, `subscription.past_due`, `subscription.scheduled_cancel`, `subscription.expired`, `subscription.paused`, `subscription.canceled`, `refund.created`
   - Copy the signing secret into `CREEM_WEBHOOK_SECRET`.
5. **Update Cloud Run Env Vars**: swap `CREEM_API_KEY` to your live `creem_...` key and set `CREEM_WEBHOOK_SECRET`.

---

## TrustMRR & Hackmas Verified Profit Setup

1. Once Creem Live Mode is approved and your first paid orders settle, connect your Creem store to **TrustMRR** (read-only revenue API key or Creem integration) to generate a publicly verified revenue link.
2. Export your Creem transaction history (`creem transactions list --limit 100 --json > transactions.json`) and Context.dev API usage/credits summary (`GET /v1/usage`) for Hackmas verified profit reporting (Gross Revenue − Refunds − API/Infra costs).
3. See [`LAUNCH_PLAYBOOK.md`](./LAUNCH_PLAYBOOK.md) for copy-paste launch posts and daily distribution steps.
