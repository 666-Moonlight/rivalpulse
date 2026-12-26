# RivalPulse — Hackmas 2026 Launch & Profit Playbook

- **Live Production URL:** https://rivalpulse-1000106024902.us-west2.run.app
- **GitHub Repository:** https://github.com/666-Moonlight/rivalpulse

Built to maximize verified profit for **Context.dev Hackmas 2026 (Track B)**. Every channel post below leads directly to the **no-signup live competitor analyzer above the fold** so prospects experience real value in 5 seconds before seeing the **$9 Launch Pass** and **$19/mo Pro** offer.

---

## 1. Pre-Launch Checklist (15 Minutes Before Posting)

- [ ] Cloud Run service deployed & returning `200 OK` on `/health`
- [ ] `BASE_URL` set to your public HTTPS domain (`.cloud.run` or custom domain)
- [ ] `SUPPORT_EMAIL` set to your live inbox and verified on `/contact`, `/terms`, `/privacy`, `/refund`
- [ ] Creem Live Mode approved, `npm run creem:sync` executed against live key, and `/api/webhooks/creem` registered with `CREEM_WEBHOOK_SECRET`
- [ ] Run 1 real $9 live purchase (or test checkout before switching) to verify `checkout.completed` flips your workspace to `Launch Pass` instantly
- [ ] Pre-test 3 well-known domains (`linear.app`, `vercel.com/pricing`, `stripe.com/pricing`) so screenshots/GIFs show crisp extracted pricing tiers

---

## 2. Show HN Post (Hacker News)

**Title:**
`Show HN: RivalPulse – Instant competitor pricing & changelog radar (powered by Context.dev)`

**Body:**
> Hey HN,
>
> I got tired of finding out a competitor quietly hiked seat prices or dropped a free tier *during* a customer discovery call. Most "competitive intelligence" suites cost $500–$2,000/mo and force a sales demo before you can see a single pricing page.
>
> So I built **RivalPulse**: paste any public SaaS domain right on the homepage (no signup required) and it runs a live scrape + web search via Context.dev to extract:
>
> - Structured pricing tiers (explicitly keeping "Custom / Contact sales" separate from `$0` free tiers, with source links on every row)
> - Hero positioning headlines, value pillars, CTAs, and trust signals
> - Recent web/changelog signals
> - Side-by-side comparison battlecards exportable to Markdown & CSV
> - A lightweight Watchlist that computes structured pricing & copy diffs on re-scan and routes alerts to Slack/Discord webhooks
>
> Architecture notes:
> - Single zero-dependency Node.js 22 ESM server using built-in `node:sqlite`, `node:http`, and `node:crypto`
> - Strict SSRF protection (blocks private IPv4/IPv6 ranges, cloud metadata endpoints, and DNS rebinding before scraping or dispatching webhooks)
> - Built-in Context.dev keyless fallback + full Brand Intelligence & Cloud Monitors when an API key is configured
> - Monetized via Creem (Merchant of Record) with a $9 one-time Launch Pass or $19/mo Pro plan — free tier includes instant audits + 1 watched URL
>
> Live demo (no account needed): https://YOUR_LIVE_URL
>
> Would love feedback on pricing extraction edge cases across weird SaaS pricing tables!

---

## 3. Reddit Launch Posts

### r/SaaS
**Title:** `I built a $9 one-time Competitor Pricing & Positioning Radar (no $500/mo enterprise CI contract) — try any domain live`

**Body:**
> Every time I launch or adjust SaaS pricing, I end up opening 12 tabs of competitor `/pricing` and `/changelog` pages and manually pasting numbers into a Notion table that goes stale two weeks later.
>
> I built **RivalPulse** to automate that loop in under 10 seconds:
> 1. Drop any competitor URL (`linear.app`, `vercel.com/pricing`, etc.) on the homepage — **no signup wall**
> 2. It pulls live page content + recent launch signals via Context.dev and structures the pricing tiers, billing basis, headlines, and counter-positioning angles
> 3. Compare 2–4 competitors side-by-side and export straight to Markdown or CSV battlecards
> 4. Add pricing URLs to your Watchlist to catch price hikes or headline pivots with Slack/Discord webhook alerts
>
> **Pricing:**
> - Free: Unlimited instant audits + 1 watched URL
> - **$9 one-time Launch Pass**: Unlimited watchlist, full diff history, Markdown/CSV battlecard exports, Slack/Discord alerts
> - **$19/mo Pro**: Continuous team monitoring + Context.dev Cloud Monitor sync
>
> Link: https://YOUR_LIVE_URL
>
> Drop your SaaS category or a competitor domain in the comments and I'll run a teardown + share the battlecard!

### r/SideProject
**Title:** `Built RivalPulse in Node.js 22 (zero npm deps!) — live competitor pricing extractor + battlecard generator`

**Body:**
> Built this for Hackmas 2026: **RivalPulse** turns any competitor's website into a structured pricing matrix, positioning teardown, and change-diff watchlist in seconds.
>
> Fun technical stack:
> - Pure Node.js 22 ESM (`node:http`, `node:sqlite`, `node:crypto`) — zero `node_modules` bloat, cold-starts in <50ms on Cloud Run
> - Powered by Context.dev live web scrape, search, brand intelligence, and monitors APIs
> - Creem as Merchant of Record ($9 Launch Pass / $19/mo Pro) with HMAC-SHA256 verified webhooks
>
> Try running a live audit on your own pricing page to see what a competitor sees: https://YOUR_LIVE_URL

---

## 4. X / Twitter Launch Thread (5 Posts)

**Tweet 1 (Hook + GIF/Screenshot of live audit on linear.app & vercel.com):**
> Competitors quietly change pricing 2–3x a year. Most founders find out from a lost prospect.
>
> I built RivalPulse: paste any SaaS domain → get a live pricing matrix, positioning teardown, and exportable battlecard in 5 seconds.
>
> No signup wall. Try it live: https://YOUR_LIVE_URL 🧵👇

**Tweet 2 (Show the output):**
> Instead of vague AI fluff, RivalPulse separates:
>
> 1. Sourced facts (pricing tiers, billing basis, source links, hero H1, CTAs)
> 2. Recent launches & changelog signals (live via @contextdotdev)
> 3. Counter-positioning angles (e.g., per-seat tax vs flat pricing)
>
> Unknown prices stay "Custom" — never hallucinated as $0.

**Tweet 3 (Show side-by-side Battlecard + Watchlist Diff):**
> Audit 3 competitors → get a side-by-side Battlecard exportable to Markdown or CSV.
>
> Add their `/pricing` URL to your Watchlist → RivalPulse catches price jumps (`$12/mo → $16/mo`) and copy pivots, then pings your Slack or Discord webhook.

**Tweet 4 (Offer — low-friction $9 impulse conversion):**
> Enterprise competitive-intel tools charge $1,000/mo.
>
> RivalPulse:
> • Free: Instant live audits + 1 watched URL
> • Launch Pass: $9 ONE-TIME (unlimited watchlist, battlecard exports, Slack/Discord alerts)
> • Pro: $19/mo (continuous radar + cloud monitor sync)
>
> Global checkout & tax receipts handled by @creem_io.

**Tweet 5 (Engagement CTA):**
> Reply with your startup URL + 1 competitor and I'll reply with your side-by-side pricing battlecard generated by RivalPulse 👇
>
> Or run it yourself right now: https://YOUR_LIVE_URL

---

## 5. High-Conversion Distribution Loop (First 48 Hours)

1. **Direct Reply Teardowns (Highest ROI for $9 Launch Pass):** Search X, Indie Hackers, and r/SaaS for founders asking *"feedback on my pricing page?"* — run their URL + 2 competitors in RivalPulse, share a screenshot of the battlecard, and link to RivalPulse.
2. **Product Hunt / Uneed / MicroLaunch Listing:** Submit RivalPulse with the "$9 Launch Pass (one-time)" hook — lifetime/one-time launch passes convert 3–5× higher than $19/mo subscriptions in the first week!
3. **Built-in Share Trigger:** Every exported Markdown dossier includes `Powered by RivalPulse + Context.dev`, driving organic referrals when pasted into team Notion docs and Slack channels.

---

## 6. Hackmas 2026 Verified Profit Export Checklist

Before the Hackmas submission deadline, generate your auditable profit package:

1. **Creem Revenue Export:**
   ```bash
   creem stats summary --json > hackmas-creem-stats.json
   creem transactions list --limit 100 --json > hackmas-creem-transactions.json
   ```
2. **TrustMRR Verification Link:**
   - Connect your live Creem store on TrustMRR and include the public verified MRR/revenue URL in your Hackmas submission.
3. **API & Infrastructure Costs:**
   - Export Context.dev usage (`GET https://api.context.dev/v1/usage` with your `CONTEXT_DEV_API_KEY`) and Google Cloud Run billing summary (Starter Tier / Free Tier = `$0.00`).
4. **Net Verified Profit Calculation:**
   `Verified Profit = Gross Creem Paid Transactions − Refunds − Creem MoR Fees − Context.dev Credits Cost − Hosting Cost`
