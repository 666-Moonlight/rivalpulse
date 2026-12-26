function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderLegalShell({ title, description, supportEmail, activePath, bodyHtml }) {
  const safeEmail = escapeHtml(supportEmail);
  const year = new Date().getUTCFullYear();
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <script>
    try {
      document.querySelector('meta[name="color-scheme"]').content = localStorage.getItem("color-scheme") ?? "light dark";
    } catch {}
  </script>
  <title>${escapeHtml(title)} — RivalPulse</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      <a class="brand-lockup" href="/">
        <span class="brand-mark" aria-hidden="true">RP</span>
        <span class="brand-name">RivalPulse</span>
      </a>
      <nav class="header-nav" aria-label="Legal navigation">
        <a href="/">Back to App</a>
        <a href="/terms" ${activePath === '/terms' ? 'aria-current="page"' : ''}>Terms</a>
        <a href="/privacy" ${activePath === '/privacy' ? 'aria-current="page"' : ''}>Privacy</a>
        <a href="/refund" ${activePath === '/refund' ? 'aria-current="page"' : ''}>Refunds</a>
        <a href="/contact" ${activePath === '/contact' ? 'aria-current="page"' : ''}>Contact</a>
      </nav>
    </div>
  </header>

  <main class="container legal-main">
    <article class="legal-card">
      ${bodyHtml}
    </article>
  </main>

  <footer class="site-footer">
    <div class="container footer-inner">
      <p>&copy; ${year} RivalPulse. Competitor Intelligence Radar powered by Context.dev. Payments &amp; tax compliance handled by Creem (Merchant of Record).</p>
      <p>Support: <a href="mailto:${safeEmail}">${safeEmail}</a></p>
    </div>
  </footer>
</body>
</html>`;
}

export function renderLegalPage(pathname, { supportEmail }) {
  const safeEmail = escapeHtml(supportEmail);
  const effectiveDate = 'December 26, 2026';

  if (pathname === '/terms') {
    return renderLegalShell({
      title: 'Terms of Service',
      description: 'RivalPulse Terms of Service and acceptable use policy.',
      supportEmail,
      activePath: '/terms',
      bodyHtml: `
        <p class="eyebrow">Legal &amp; Compliance</p>
        <h1>Terms of Service</h1>
        <p class="muted">Effective Date: ${effectiveDate}</p>

        <h2>1. Service Description</h2>
        <p>RivalPulse is a B2B software-as-a-service (SaaS) platform that analyzes publicly accessible company websites, pricing pages, public changelogs, and brand assets to generate structured competitor intelligence dossiers, battlecards, and change alerts.</p>

        <h2>2. Acceptable Use</h2>
        <ul>
          <li>You may only monitor publicly accessible web pages that you have a legitimate business purpose to track.</li>
          <li>You must not use RivalPulse to probe private networks, bypass authentication walls, collect personal data lists, or violate applicable law.</li>
          <li>Automated rate limits and URL safety checks (SSRF protections) apply to all workspaces.</li>
        </ul>

        <h2>3. Billing, Subscriptions &amp; Merchant of Record</h2>
        <p>All payments, invoicing, VAT/GST/sales tax calculation, and subscription billing for RivalPulse are processed by <strong>Creem</strong> as our authorized Merchant of Record. By purchasing a Launch Pass ($9 one-time) or Pro Monthly subscription ($19/month), you agree to Creem's checkout and buyer terms.</p>
        <p>Pro Monthly subscriptions renew automatically each month until canceled. You may cancel or manage your payment method directly from inside RivalPulse via the <strong>Manage Billing</strong> button (Creem Customer Portal) at any time, with no lock-in.</p>

        <h2>4. Data Accuracy &amp; Disclaimers</h2>
        <p>RivalPulse presents sourced excerpts from public websites alongside clearly labeled automated analysis. Public web pages change frequently; you are responsible for verifying commercial terms directly at the cited source URLs before making business decisions. The service is provided "as is" without warranties of uninterrupted availability.</p>

        <h2>5. Contact</h2>
        <p>Questions about these Terms? Email us at <a href="mailto:${safeEmail}">${safeEmail}</a>. We respond within 1–2 business days.</p>
      `,
    });
  }

  if (pathname === '/privacy') {
    return renderLegalShell({
      title: 'Privacy Policy',
      description: 'How RivalPulse collects, uses, and protects your workspace and billing data.',
      supportEmail,
      activePath: '/privacy',
      bodyHtml: `
        <p class="eyebrow">Legal &amp; Compliance</p>
        <h1>Privacy Policy</h1>
        <p class="muted">Effective Date: ${effectiveDate}</p>

        <h2>1. Information We Collect</h2>
        <ul>
          <li><strong>Workspace Data:</strong> Anonymous workspace identifiers, the public competitor URLs you audit or add to your watchlist, historical page snapshots, and optional Slack/Discord webhook URLs you configure.</li>
          <li><strong>Billing Metadata:</strong> When you purchase a plan through Creem (our Merchant of Record), Creem sends us your order status, customer ID, subscription ID, and email address via signed webhooks to activate your workspace features. RivalPulse never stores raw credit card numbers.</li>
        </ul>

        <h2>2. Third-Party Subprocessors</h2>
        <ul>
          <li><strong>Context.dev:</strong> Processes the public competitor URLs and search queries you submit to retrieve live page Markdown, public search signals, and brand metadata.</li>
          <li><strong>Creem:</strong> Acts as Merchant of Record for payment processing, global tax compliance, receipts, and customer billing portal access.</li>
        </ul>

        <h2>3. Data Retention &amp; Deletion</h2>
        <p>We retain watchlist snapshots and workspace entitlements only while needed to deliver the service. You may delete any watched URL directly in the dashboard at any time, or request complete deletion of your workspace and billing records by emailing <a href="mailto:${safeEmail}">${safeEmail}</a>.</p>

        <h2>4. Security</h2>
        <p>All webhook deliveries from Creem are verified using HMAC-SHA256 signatures, and all user-submitted URLs undergo strict SSRF validation prior to scraping or webhook dispatch.</p>
      `,
    });
  }

  if (pathname === '/refund') {
    return renderLegalShell({
      title: 'Refund & Cancellation Policy',
      description: 'Clear 14-day refund guarantee and self-serve cancellation policy for RivalPulse.',
      supportEmail,
      activePath: '/refund',
      bodyHtml: `
        <p class="eyebrow">Legal &amp; Compliance</p>
        <h1>Refund &amp; Cancellation Policy</h1>
        <p class="muted">Effective Date: ${effectiveDate}</p>

        <h2>1. 14-Day Money-Back Guarantee</h2>
        <p>If RivalPulse does not deliver clear value for your team, you may request a full refund within <strong>14 calendar days</strong> of your initial Launch Pass ($9 one-time) or Pro Monthly ($19/month) purchase—no complicated hoops required.</p>

        <h2>2. Instant Self-Serve Subscription Cancellation</h2>
        <p>You can cancel your Pro Monthly subscription at any time directly inside the RivalPulse app by clicking <strong>Manage Billing</strong> to open your Creem Customer Portal. When canceled, you retain Pro access through the end of your current billing period and will not be charged again.</p>

        <h2>3. How to Request a Refund</h2>
        <p>Email <a href="mailto:${safeEmail}">${safeEmail}</a> with your receipt email address or Creem order ID. Because Creem acts as our Merchant of Record, approved refunds are issued directly back to your original payment method and typically appear within 5–10 business days.</p>

        <h2>4. Response Time</h2>
        <p>We review and respond to all billing and refund requests within <strong>1–2 business days</strong> (always within 3 business days).</p>
      `,
    });
  }

  if (pathname === '/contact') {
    return renderLegalShell({
      title: 'Contact & Customer Support',
      description: 'Reach the RivalPulse support team for billing, technical help, or cancellation requests.',
      supportEmail,
      activePath: '/contact',
      bodyHtml: `
        <p class="eyebrow">Customer Support</p>
        <h1>Contact RivalPulse</h1>
        <p>We're here to help with competitor audit questions, webhook integrations, subscription management, and refund requests.</p>

        <div class="contact-grid">
          <div class="contact-box">
            <h2>Email Support</h2>
            <p><a class="strong-link" href="mailto:${safeEmail}">${safeEmail}</a></p>
            <p class="muted">Response SLA: Within 1–2 business days (Mon–Fri, UTC).</p>
          </div>
          <div class="contact-box">
            <h2>Billing &amp; Cancellations</h2>
            <p>Payments and tax receipts are managed by <strong>Creem</strong> (Merchant of Record).</p>
            <p>Use the <strong>Manage Billing</strong> button on the RivalPulse dashboard to update cards, download invoices, or cancel your subscription immediately.</p>
          </div>
        </div>

        <h2>Helpful Information to Include</h2>
        <ul>
          <li>Your Workspace ID (shown in the RivalPulse dashboard header)</li>
          <li>The email address used at Creem checkout (for billing or refund inquiries)</li>
          <li>The competitor domain or webhook URL if reporting a technical issue</li>
        </ul>
      `,
    });
  }

  return null;
}
