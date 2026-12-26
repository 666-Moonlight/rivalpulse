const STORAGE_WS_KEY = 'rivalpulse_workspace_id';

const state = {
  workspaceId: null,
  config: null,
  workspace: null,
  quota: null,
  audits: [],
  watchlist: [],
  activeAudit: null,
};

// --- Theme Toggle (Modern Web Guidance two-state system-reverting pattern) ---
function initThemeToggle() {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const toggleBtn = document.getElementById('themeToggle');
  if (!meta || !toggleBtn) return;

  const getSystemScheme = () =>
    window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

  const applyStored = () => {
    let stored = null;
    try {
      stored = localStorage.getItem('color-scheme');
    } catch {}
    meta.content = stored === 'dark' || stored === 'light' ? stored : 'light dark';
  };

  toggleBtn.addEventListener('click', () => {
    let stored = null;
    try {
      stored = localStorage.getItem('color-scheme');
    } catch {}
    const rendered = stored === 'dark' || stored === 'light' ? stored : getSystemScheme();
    const target = rendered === 'dark' ? 'light' : 'dark';
    const system = getSystemScheme();

    try {
      if (target === system) {
        localStorage.removeItem('color-scheme');
        meta.content = 'light dark';
      } else {
        localStorage.setItem('color-scheme', target);
        meta.content = target;
      }
    } catch {
      meta.content = target;
    }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === 'color-scheme') applyStored();
  });
}

// --- Safari fallback for <dialog closedby="any"> ---
function initDialogFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

// --- Accessible ARIA error sync for :user-invalid ---
function initFormAriaSync() {
  const announcer = document.createElement('div');
  announcer.setAttribute('aria-live', 'polite');
  announcer.classList.add('visually-hidden');
  document.body.append(announcer);

  const linkError = (el, shown) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };

  const syncAria = (el, announce = false) => {
    if (!el.matches?.('input, select, textarea')) return;
    const invalid = CSS.supports('selector(:user-invalid)')
      ? el.matches(':user-invalid')
      : el.classList.contains('user-invalid-fallback');
    el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    linkError(el, invalid);
    if (invalid && announce && el.dataset.error) {
      const errNode = document.getElementById(el.dataset.error);
      if (errNode) announcer.textContent = errNode.textContent.trim();
    }
  };

  document.querySelectorAll('input, select, textarea').forEach((el) => syncAria(el));
  document.addEventListener('blur', (e) => syncAria(e.target, true), true);
  document.addEventListener('input', (e) => syncAria(e.target, false));
  document.addEventListener('invalid', (e) => syncAria(e.target, false), true);
}

// --- API Helper ---
function getOrInitWorkspaceId() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('workspace');
  if (fromUrl && /^[a-zA-Z0-9_-]{4,64}$/.test(fromUrl)) {
    try {
      localStorage.setItem(STORAGE_WS_KEY, fromUrl);
    } catch {}
    return fromUrl;
  }
  try {
    const existing = localStorage.getItem(STORAGE_WS_KEY);
    if (existing && /^[a-zA-Z0-9_-]{4,64}$/.test(existing)) return existing;
  } catch {}
  return '';
}

async function apiFetch(url, options = {}) {
  const headers = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(state.workspaceId ? { 'x-workspace-id': state.workspaceId } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(url, { ...options, headers });
  const contentType = res.headers.get('content-type') || '';

  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    let code = null;
    if (contentType.includes('application/json')) {
      const data = await res.json().catch(() => ({}));
      errMsg = data.error || errMsg;
      code = data.code || null;
    }
    const err = new Error(errMsg);
    err.status = res.status;
    err.code = code;
    throw err;
  }

  if (contentType.includes('application/json')) {
    return res.json();
  }
  return res.text();
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatPlanLabel(ws) {
  if (!ws) return 'Free Plan';
  if (ws.plan === 'pro_monthly' && ws.isPaid) return 'Pro Monthly';
  if (ws.plan === 'launch_pass' && ws.isPaid) return 'Launch Pass';
  return 'Free Plan';
}

// --- Rendering ---
function renderWorkspaceChrome() {
  const ws = state.workspace;
  const quota = state.quota;
  const cfg = state.config;

  if (ws?.id) {
    state.workspaceId = ws.id;
    try {
      localStorage.setItem(STORAGE_WS_KEY, ws.id);
    } catch {}
    document.getElementById('footerWorkspaceId').textContent = ws.id;
  }

  const pill = document.getElementById('planPill');
  pill.textContent = formatPlanLabel(ws);
  pill.classList.toggle('is-paid', Boolean(ws?.isPaid));

  const manageBtn = document.getElementById('manageBillingBtn');
  manageBtn.hidden = !ws?.creemCustomerId;

  const pastDueBanner = document.getElementById('pastDueBanner');
  pastDueBanner.hidden = ws?.status !== 'past_due';

  if (quota) {
    const quotaBadge = document.getElementById('quotaBadge');
    quotaBadge.textContent = ws?.isPaid
      ? `${quota.used} / ${quota.maxAllowed} Pro slots used`
      : `${quota.used} / ${quota.maxAllowed} Free URL used`;
  }

  const webhookLock = document.getElementById('webhookLockBadge');
  if (ws?.isPaid) {
    webhookLock.textContent = 'Unlocked';
    webhookLock.className = 'badge badge-signal';
  } else {
    webhookLock.textContent = 'Pro / Launch Pass';
    webhookLock.className = 'badge badge-neutral';
  }

  const webhookInput = document.getElementById('webhookUrl');
  if (ws?.webhookUrl && !webhookInput.value) {
    webhookInput.value = ws.webhookUrl;
  }

  if (cfg) {
    const modeBadge = document.getElementById('contextModeBadge');
    modeBadge.textContent = cfg.hasContextApiKey
      ? 'Context.dev Full Stack (Scrape + Search + Brand + Monitors)'
      : 'Context.dev Live Mode (Keyless Scrape + Search)';

    document.getElementById('contextMonitorSyncRow').hidden = !(cfg.hasContextApiKey && ws?.isPaid);

    const emailHref = `mailto:${cfg.supportEmail}`;
    const footerEmail = document.getElementById('footerSupportEmail');
    const pricingEmail = document.getElementById('pricingSupportEmail');
    footerEmail.href = emailHref;
    footerEmail.textContent = cfg.supportEmail;
    pricingEmail.href = emailHref;
    pricingEmail.textContent = cfg.supportEmail;
  }
}

function renderAudit(audit) {
  state.activeAudit = audit;
  const section = document.getElementById('auditResultsSection');
  section.hidden = false;

  const brandName = audit.brand?.name || audit.domain;
  document.getElementById('dossierName').textContent = brandName;
  document.getElementById('dossierDomain').textContent = audit.domain;
  document.getElementById('dossierMode').textContent =
    audit.contextMeta?.mode === 'authenticated'
      ? 'Context.dev Authenticated'
      : 'Context.dev Keyless Live';
  document.getElementById('dossierMeta').textContent = `Observed ${formatDate(audit.observedAt)} • Source: ${audit.pricingUrl || audit.url}`;

  // Avatar or official Context.dev Brand logo
  const avatar = document.getElementById('dossierAvatar');
  const logoUrl = audit.brand?.logoLight || audit.brand?.logoDark;
  if (logoUrl && /^https?:\/\//i.test(logoUrl)) {
    avatar.innerHTML = `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(brandName)} logo">`;
  } else {
    avatar.textContent = brandName.slice(0, 2).toUpperCase();
  }

  // Brand palette swatches when available
  const paletteEl = document.getElementById('dossierPalette');
  const palette = audit.brand?.colors?.palette || [];
  if (palette.length > 0) {
    paletteEl.hidden = false;
    paletteEl.innerHTML = palette
      .slice(0, 6)
      .map(
        (c) =>
          `<span class="swatch" style="background:${escapeHtml(c.hex)}" title="${escapeHtml(c.name || c.hex)} (${escapeHtml(c.hex)})"></span>`
      )
      .join('');
  } else {
    paletteEl.hidden = true;
    paletteEl.innerHTML = '';
  }

  // Export links
  const wsParam = encodeURIComponent(state.workspaceId || '');
  document.getElementById('downloadMarkdownBtn').href =
    `/api/audits/${encodeURIComponent(audit.id)}/export?format=markdown&workspaceId=${wsParam}`;
  document.getElementById('downloadJsonBtn').href =
    `/api/audits/${encodeURIComponent(audit.id)}/export?format=json&workspaceId=${wsParam}`;

  const pricingLink = document.getElementById('pricingSourceLink');
  pricingLink.href = audit.pricingUrl || audit.url;

  // Pricing table
  const tiers = audit.pricingTiers || [];
  const pricingEmpty = document.getElementById('pricingEmptyState');
  const pricingWrap = document.getElementById('pricingTableWrap');
  const pricingBody = document.getElementById('pricingTableBody');

  if (tiers.length === 0) {
    pricingEmpty.hidden = false;
    pricingWrap.hidden = true;
    pricingBody.innerHTML = '';
  } else {
    pricingEmpty.hidden = true;
    pricingWrap.hidden = false;
    pricingBody.innerHTML = tiers
      .map(
        (tier) => `
      <tr>
        <th scope="row">${escapeHtml(tier.plan)}</th>
        <td class="price-cell">${escapeHtml(tier.displayPrice)}</td>
        <td>${escapeHtml(tier.billingBasis ? tier.billingBasis.replace(/_/g, ' ') : 'Not stated')}</td>
        <td>${escapeHtml(tier.unit || '—')}</td>
        <td>${
          tier.highlights?.length
            ? escapeHtml(tier.highlights.slice(0, 2).join(' • '))
            : '<span class="muted-sm">See source page</span>'
        }</td>
        <td><a class="text-link" href="${escapeHtml(tier.sourceUrl || audit.url)}" target="_blank" rel="noopener noreferrer">Source</a></td>
      </tr>`
      )
      .join('');
  }

  // Positioning facts
  document.getElementById('posHeadline').textContent = audit.positioning?.headline || 'Not detected';
  document.getElementById('posSubheadline').textContent =
    audit.positioning?.subheadline || 'Not detected on primary page';

  const ctasEl = document.getElementById('posCtas');
  const ctas = audit.positioning?.ctas || [];
  ctasEl.innerHTML = ctas.length
    ? ctas.map((c) => `<span class="tag">${escapeHtml(c)}</span>`).join('')
    : '<span class="muted-sm">No explicit CTA links parsed</span>';

  const pillarsEl = document.getElementById('posPillars');
  const pillars = audit.positioning?.valuePillars || [];
  pillarsEl.innerHTML = pillars.length
    ? pillars.map((p) => `<li>${escapeHtml(p)}</li>`).join('')
    : '<li class="muted-sm">No secondary headings parsed</li>';

  const proofEl = document.getElementById('posProof');
  const proof = audit.positioning?.proofSignals || [];
  proofEl.innerHTML = proof.length
    ? proof.map((p) => `<li>${escapeHtml(p)}</li>`).join('')
    : '<li class="muted-sm">No compliance or customer metrics detected on this page</li>';

  // Recent signals
  const signalsEl = document.getElementById('signalsList');
  const signals = audit.recentSignals || [];
  signalsEl.innerHTML = signals.length
    ? signals
        .map(
          (sig) => `
      <li class="signal-item">
        <div class="signal-top">
          <span class="badge ${
            sig.category === 'pricing'
              ? 'badge-warn'
              : sig.category === 'launch'
                ? 'badge-signal'
                : 'badge-neutral'
          }">${escapeHtml(sig.category)}</span>
          <span class="muted-sm">${sig.publishedAt ? escapeHtml(sig.publishedAt.slice(0, 10)) : 'Live web'}</span>
        </div>
        <a class="signal-title" href="${escapeHtml(sig.url)}" target="_blank" rel="noopener noreferrer">
          ${escapeHtml(sig.title)}
        </a>
        ${sig.description ? `<p class="muted-sm">${escapeHtml(sig.description.slice(0, 150))}</p>` : ''}
      </li>`
        )
        .join('')
    : '<li class="muted-sm">No live search signals returned for this query.</li>';

  // Automated Analysis
  const analysis = audit.analysis || {};
  document.getElementById('analysisMotionBadge').textContent =
    analysis.pricingMotion || 'Undetermined';
  document.getElementById('analysisDisclaimer').textContent = analysis.disclaimer || '';
  document.getElementById('kpiEntryPrice').textContent =
    analysis.entryPaidPrice != null ? `$${analysis.entryPaidPrice}` : 'Custom / Unknown';
  document.getElementById('kpiFreeTier').textContent = analysis.hasFreeTier ? 'Yes' : 'No';
  document.getElementById('kpiEnterprise').textContent = analysis.hasEnterpriseSalesMotion
    ? 'Yes'
    : 'No';
  document.getElementById('kpiVelocity').textContent = analysis.signalVelocity || '—';

  const angles = analysis.counterPositioningAngles || [];
  document.getElementById('counterAnglesList').innerHTML = angles
    .map((a) => `<li>${escapeHtml(a)}</li>`)
    .join('');
}

function renderBattlecard() {
  const emptyEl = document.getElementById('battlecardEmpty');
  const wrapEl = document.getElementById('battlecardTableWrap');
  const bodyEl = document.getElementById('battlecardBody');

  // Deduplicate by domain (keep newest audit per domain) for clean side-by-side comparison
  const latestByDomain = [];
  const seen = new Set();
  for (const audit of state.audits) {
    if (!seen.has(audit.domain)) {
      seen.add(audit.domain);
      latestByDomain.push(audit);
    }
  }

  if (latestByDomain.length === 0) {
    emptyEl.hidden = false;
    wrapEl.hidden = true;
    return;
  }

  emptyEl.hidden = true;
  wrapEl.hidden = false;
  bodyEl.innerHTML = latestByDomain
    .map((audit) => {
      const tiersSummary = (audit.pricingTiers || [])
        .slice(0, 4)
        .map((t) => `${t.plan}: ${t.displayPrice}`)
        .join(' • ');
      return `
        <tr>
          <th scope="row">
            <div>${escapeHtml(audit.brand?.name || audit.domain)}</div>
            <div class="muted-sm">${escapeHtml(audit.domain)}</div>
          </th>
          <td>${escapeHtml(audit.analysis?.pricingMotion || '—')}</td>
          <td class="price-cell">${
            audit.analysis?.entryPaidPrice != null
              ? `$${escapeHtml(audit.analysis.entryPaidPrice)}`
              : 'Custom / —'
          }</td>
          <td>${escapeHtml(tiersSummary || 'No tiers parsed')}</td>
          <td>${escapeHtml((audit.positioning?.headline || '—').slice(0, 90))}</td>
          <td>
            <button type="button" class="btn btn-ghost btn-sm" data-open-audit="${escapeHtml(audit.id)}">
              Inspect
            </button>
          </td>
        </tr>`;
    })
    .join('');
}

function renderWatchlist() {
  const container = document.getElementById('watchlistItems');
  if (!state.watchlist || state.watchlist.length === 0) {
    container.innerHTML = `
      <div class="card empty-card">
        <p>No competitor URLs watched yet. Add a pricing or changelog URL above to start tracking changes.</p>
      </div>`;
    return;
  }

  container.innerHTML = state.watchlist
    .map((item) => {
      const status = item.lastStatus || 'pending';
      let badgeClass = 'badge-neutral';
      let badgeText = status;
      if (status.includes('pricing_alert')) {
        badgeClass = 'badge-danger';
        badgeText = 'Pricing Alert';
      } else if (status.includes('changed')) {
        badgeClass = 'badge-warn';
        badgeText = 'Copy Changed';
      } else if (status === 'unchanged') {
        badgeClass = 'badge-signal';
        badgeText = 'Baseline / Unchanged';
      } else if (status.startsWith('error:')) {
        badgeClass = 'badge-danger';
        badgeText = 'Scan Failed';
      }

      const summary = item.latestSnapshot?.diff?.summary || 'Baseline captured.';

      return `
        <article class="card watch-card">
          <div class="watch-info">
            <div class="dossier-title-row">
              <h4>${escapeHtml(item.name)}</h4>
              <span class="badge ${badgeClass}">${escapeHtml(badgeText)}</span>
              ${
                item.contextMonitorId
                  ? '<span class="badge badge-accent">Context Monitor Synced</span>'
                  : ''
              }
            </div>
            <div class="watch-meta">
              <a class="text-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.url)}</a>
              <span>&bull; Checked: ${escapeHtml(formatDate(item.lastCheckedAt))}</span>
              <span>&bull; Snapshots: ${item.snapshotCount || 0}</span>
            </div>
            <p class="muted-sm">${escapeHtml(summary)}</p>
          </div>
          <div class="button-group">
            <button type="button" class="btn btn-secondary btn-sm" data-rescan-id="${escapeHtml(item.id)}">
              Re-scan Now
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-diff-id="${escapeHtml(item.id)}">
              Inspect Diffs
            </button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-delete-id="${escapeHtml(item.id)}">
              Remove
            </button>
          </div>
        </article>`;
    })
    .join('');
}

// --- Actions ---
async function bootstrap() {
  state.workspaceId = getOrInitWorkspaceId();

  const [config, wsData] = await Promise.all([
    apiFetch('/api/config'),
    apiFetch('/api/workspace'),
  ]);

  state.config = config;
  state.workspace = wsData.workspace;
  state.quota = wsData.quota;
  state.audits = wsData.audits || [];
  state.watchlist = wsData.watchlist || [];

  renderWorkspaceChrome();
  renderBattlecard();
  renderWatchlist();

  if (state.audits.length > 0) {
    renderAudit(state.audits[0]);
  }

  // Handle return from Creem checkout
  const params = new URLSearchParams(window.location.search);
  if (params.get('checkout') === 'success') {
    const banner = document.getElementById('checkoutBanner');
    const bannerText = document.getElementById('checkoutBannerText');
    banner.hidden = false;
    bannerText.textContent = state.workspace?.isPaid
      ? `Upgrade active! Your workspace is now on ${formatPlanLabel(state.workspace)}.`
      : 'Checkout completed! Waiting for Creem webhook confirmation (refresh in a few seconds if pending).';
  }
}

async function runAudit(urlValue) {
  const statusEl = document.getElementById('auditStatus');
  const errorEl = document.getElementById('auditError');
  const submitBtn = document.getElementById('auditSubmitBtn');

  errorEl.hidden = true;
  statusEl.hidden = false;
  statusEl.textContent =
    'Validating public URL and querying Context.dev live scrape & search...';
  submitBtn.disabled = true;

  try {
    const result = await apiFetch('/api/audit', {
      method: 'POST',
      body: JSON.stringify({ url: urlValue, workspaceId: state.workspaceId }),
    });

    if (result.workspace) state.workspace = result.workspace;
    state.audits = [result.audit, ...state.audits.filter((a) => a.id !== result.audit.id)];
    renderWorkspaceChrome();
    renderAudit(result.audit);
    renderBattlecard();

    statusEl.textContent = `Live audit completed for ${result.audit.domain} (${result.audit.pricingTiers.length} pricing tier${result.audit.pricingTiers.length === 1 ? '' : 's'} extracted).`;
    document.getElementById('auditResultsSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    statusEl.hidden = true;
    errorEl.hidden = false;
    errorEl.textContent = err.message;
  } finally {
    submitBtn.disabled = false;
  }
}

async function addWatch(urlValue, nameValue = '', frequencyHours = 24, syncContextMonitor = false) {
  const msgEl = document.getElementById('watchFormMsg');
  const submitBtn = document.getElementById('watchSubmitBtn');
  msgEl.className = 'inline-feedback';
  msgEl.textContent = 'Capturing live baseline snapshot via Context.dev...';
  submitBtn.disabled = true;

  try {
    const res = await apiFetch('/api/watchlist', {
      method: 'POST',
      body: JSON.stringify({
        url: urlValue,
        name: nameValue,
        frequencyHours: Number(frequencyHours) || 24,
        syncContextMonitor,
      }),
    });
    state.quota = res.quota;
    const wsData = await apiFetch('/api/watchlist');
    state.watchlist = wsData.watchlist;
    state.quota = wsData.quota;
    renderWorkspaceChrome();
    renderWatchlist();
    msgEl.className = 'inline-feedback is-ok';
    msgEl.textContent = `Added ${res.watch.name} and captured baseline snapshot.`;
    document.getElementById('watchForm').reset();
  } catch (err) {
    msgEl.className = 'inline-feedback is-error';
    msgEl.textContent = err.message;
    if (err.status === 402) {
      document.getElementById('pricing').scrollIntoView({ behavior: 'smooth' });
    }
  } finally {
    submitBtn.disabled = false;
  }
}

async function openDiffDialog(watchId) {
  const dialog = document.getElementById('diffDialog');
  const titleEl = document.getElementById('diffDialogTitle');
  const bodyEl = document.getElementById('diffDialogBody');

  titleEl.textContent = 'Loading snapshot timeline...';
  bodyEl.innerHTML = '<p class="muted">Fetching snapshots and diffs...</p>';
  dialog.showModal();

  try {
    const data = await apiFetch(`/api/watchlist/${encodeURIComponent(watchId)}/snapshots`);
    titleEl.textContent = `${data.watch.name} (${data.watch.domain})`;

    if (!data.snapshots.length) {
      bodyEl.innerHTML = '<p class="muted">No snapshots recorded yet.</p>';
      return;
    }

    const lockedNotice = data.historyLocked
      ? `<div class="error-banner">Showing latest 2 of ${data.totalSnapshots} snapshots. Upgrade to Launch Pass ($9) or Pro ($19/mo) for full historical diff timeline.</div>`
      : '';

    bodyEl.innerHTML =
      lockedNotice +
      data.snapshots
        .map((snap) => {
          const diff = snap.diff;
          const pricingHtml = diff?.pricingChanges?.modified?.length
            ? `<ul class="diff-list">${diff.pricingChanges.modified
                .map(
                  (m) =>
                    `<li class="diff-add">PRICE CHANGE — ${escapeHtml(m.plan)}: ${escapeHtml(m.previousPrice)} &rarr; ${escapeHtml(m.currentPrice)}</li>`
                )
                .join('')}</ul>`
            : '';

          const addedHtml = (diff?.addedLines || [])
            .slice(0, 6)
            .map((line) => `<li class="diff-add">+ ${escapeHtml(line)}</li>`)
            .join('');
          const removedHtml = (diff?.removedLines || [])
            .slice(0, 6)
            .map((line) => `<li class="diff-rem">- ${escapeHtml(line)}</li>`)
            .join('');

          return `
            <div class="snapshot-entry">
              <div class="signal-top">
                <strong>${escapeHtml(formatDate(snap.fetchedAt))}</strong>
                <span class="badge ${snap.hasChanges ? 'badge-warn' : 'badge-neutral'}">
                  ${escapeHtml(diff?.severity || 'baseline')}
                </span>
              </div>
              <p class="muted-sm">${escapeHtml(diff?.summary || 'Captured snapshot.')}</p>
              ${pricingHtml}
              ${
                addedHtml || removedHtml
                  ? `<ul class="diff-list">${addedHtml}${removedHtml}</ul>`
                  : ''
              }
            </div>`;
        })
        .join('');
  } catch (err) {
    bodyEl.innerHTML = `<p class="error-banner">${escapeHtml(err.message)}</p>`;
  }
}

async function startCheckout(plan) {
  const errEl = document.getElementById('billingError');
  errEl.hidden = true;
  const email = document.getElementById('billingEmail').value.trim();

  try {
    const res = await apiFetch('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan, workspaceId: state.workspaceId, email }),
    });
    if (res.checkoutUrl) {
      window.location.assign(res.checkoutUrl);
    } else {
      throw new Error('Checkout URL was not returned by the server.');
    }
  } catch (err) {
    errEl.hidden = false;
    errEl.textContent = err.message;
  }
}

async function openBillingPortal() {
  const errEl = document.getElementById('billingError');
  errEl.hidden = true;
  try {
    const res = await apiFetch('/api/billing/portal', {
      method: 'POST',
      body: JSON.stringify({ workspaceId: state.workspaceId }),
    });
    if (res.portalUrl) {
      window.location.assign(res.portalUrl);
    }
  } catch (err) {
    errEl.hidden = false;
    errEl.textContent = err.message;
    document.getElementById('pricing').scrollIntoView({ behavior: 'smooth' });
  }
}

async function exportBattlecard(format) {
  const errEl = document.getElementById('billingError');
  errEl.hidden = true;
  try {
    const content = await apiFetch('/api/battlecard/export', {
      method: 'POST',
      body: JSON.stringify({ format, workspaceId: state.workspaceId }),
    });
    const blob = new Blob([content], {
      type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'csv' ? 'rivalpulse-battlecard.csv' : 'rivalpulse-battlecard.md';
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    errEl.hidden = false;
    errEl.textContent = err.message;
    if (err.status === 402) {
      document.getElementById('pricing').scrollIntoView({ behavior: 'smooth' });
    }
  }
}

// --- Event Wiring ---
function wireEvents() {
  document.getElementById('auditForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('auditUrl');
    if (!input.value.trim()) {
      input.reportValidity();
      return;
    }
    runAudit(input.value.trim());
  });

  document.querySelectorAll('[data-sample-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.dataset.sampleUrl;
      document.getElementById('auditUrl').value = url;
      runAudit(url);
    });
  });

  document.getElementById('watchAuditedBtn').addEventListener('click', () => {
    if (!state.activeAudit) return;
    const targetUrl = state.activeAudit.pricingUrl || state.activeAudit.url;
    const label = `${state.activeAudit.brand?.name || state.activeAudit.domain} Pricing`;
    document.getElementById('watchlist').scrollIntoView({ behavior: 'smooth' });
    addWatch(targetUrl, label, 24, false);
  });

  document.getElementById('watchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const urlInput = document.getElementById('watchUrl');
    if (!urlInput.value.trim()) {
      urlInput.reportValidity();
      return;
    }
    addWatch(
      urlInput.value.trim(),
      document.getElementById('watchName').value.trim(),
      document.getElementById('watchFrequency').value,
      document.getElementById('syncContextMonitor').checked
    );
  });

  document.getElementById('battlecardBody').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-audit]');
    if (!btn) return;
    const found = state.audits.find((a) => a.id === btn.dataset.openAudit);
    if (found) {
      renderAudit(found);
      document.getElementById('auditResultsSection').scrollIntoView({ behavior: 'smooth' });
    }
  });

  document.getElementById('exportBattlecardMd').addEventListener('click', () =>
    exportBattlecard('markdown')
  );
  document.getElementById('exportBattlecardCsv').addEventListener('click', () =>
    exportBattlecard('csv')
  );

  document.getElementById('watchlistItems').addEventListener('click', async (e) => {
    const rescanBtn = e.target.closest('[data-rescan-id]');
    if (rescanBtn) {
      const id = rescanBtn.dataset.rescanId;
      rescanBtn.disabled = true;
      rescanBtn.textContent = 'Scanning...';
      try {
        await apiFetch(`/api/watchlist/${encodeURIComponent(id)}/scan`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        const list = await apiFetch('/api/watchlist');
        state.watchlist = list.watchlist;
        renderWatchlist();
      } catch (err) {
        const msgEl = document.getElementById('watchFormMsg');
        msgEl.className = 'inline-feedback is-error';
        msgEl.textContent = err.message;
      } finally {
        rescanBtn.disabled = false;
      }
      return;
    }

    const diffBtn = e.target.closest('[data-diff-id]');
    if (diffBtn) {
      openDiffDialog(diffBtn.dataset.diffId);
      return;
    }

    const delBtn = e.target.closest('[data-delete-id]');
    if (delBtn) {
      const id = delBtn.dataset.deleteId;
      delBtn.disabled = true;
      try {
        await apiFetch(`/api/watchlist/${encodeURIComponent(id)}`, { method: 'DELETE' });
        const list = await apiFetch('/api/watchlist');
        state.watchlist = list.watchlist;
        state.quota = list.quota;
        renderWorkspaceChrome();
        renderWatchlist();
      } finally {
        delBtn.disabled = false;
      }
    }
  });

  document.getElementById('webhookForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById('webhookMsg');
    msgEl.className = 'inline-feedback';
    msgEl.textContent = 'Saving webhook...';
    try {
      const webhookUrl = document.getElementById('webhookUrl').value.trim();
      const res = await apiFetch('/api/workspace/webhook', {
        method: 'PUT',
        body: JSON.stringify({ webhookUrl }),
      });
      state.workspace = res.workspace;
      msgEl.className = 'inline-feedback is-ok';
      msgEl.textContent = webhookUrl
        ? 'Webhook saved. RivalPulse will alert this endpoint on detected changes.'
        : 'Webhook cleared.';
    } catch (err) {
      msgEl.className = 'inline-feedback is-error';
      msgEl.textContent = err.message;
      if (err.status === 402) {
        document.getElementById('pricing').scrollIntoView({ behavior: 'smooth' });
      }
    }
  });

  document.getElementById('testWebhookBtn').addEventListener('click', async () => {
    const msgEl = document.getElementById('webhookMsg');
    msgEl.className = 'inline-feedback';
    msgEl.textContent = 'Sending test alert...';
    try {
      const webhookUrl = document.getElementById('webhookUrl').value.trim();
      const res = await apiFetch('/api/workspace/webhook/test', {
        method: 'POST',
        body: JSON.stringify({ webhookUrl }),
      });
      msgEl.className = res.delivery?.ok ? 'inline-feedback is-ok' : 'inline-feedback is-error';
      msgEl.textContent = res.delivery?.ok
        ? `Test alert delivered (HTTP ${res.delivery.status}).`
        : `Webhook returned HTTP ${res.delivery?.status || 'error'}.`;
    } catch (err) {
      msgEl.className = 'inline-feedback is-error';
      msgEl.textContent = err.message;
      if (err.status === 402) {
        document.getElementById('pricing').scrollIntoView({ behavior: 'smooth' });
      }
    }
  });

  document.querySelectorAll('[data-checkout-plan]').forEach((btn) => {
    btn.addEventListener('click', () => startCheckout(btn.dataset.checkoutPlan));
  });

  document.getElementById('manageBillingBtn').addEventListener('click', openBillingPortal);
  document.getElementById('pastDuePortalBtn').addEventListener('click', openBillingPortal);
  document.getElementById('dismissCheckoutBanner').addEventListener('click', () => {
    document.getElementById('checkoutBanner').hidden = true;
  });
}

initThemeToggle();
initDialogFallback();
initFormAriaSync();
wireEvents();
bootstrap().catch((err) => {
  const errEl = document.getElementById('auditError');
  errEl.hidden = false;
  errEl.textContent = `Failed to initialize RivalPulse: ${err.message}`;
});
