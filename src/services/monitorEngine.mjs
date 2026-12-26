import { computeSnapshotDiff, extractCompetitorIntelligence } from '../utils/extractor.mjs';
import { validatePublicUrl } from '../utils/ssrf.mjs';

export class MonitorEngine {
  constructor({ store, contextClient, config, fetchImpl = fetch, resolveDns = true }) {
    this.store = store;
    this.contextClient = contextClient;
    this.config = config;
    this.fetch = fetchImpl;
    this.resolveDns = resolveDns;
  }

  getQuota(workspace) {
    const maxAllowed = workspace.isPaid
      ? this.config.limits.paidWatchlistMax
      : this.config.limits.freeWatchlistMax;
    const used = this.store.countWatchlist(workspace.id);
    return {
      plan: workspace.plan,
      isPaid: workspace.isPaid,
      used,
      maxAllowed,
      remaining: Math.max(0, maxAllowed - used),
    };
  }

  async addCompetitorWatch(workspace, { url, name, frequencyHours = 24, syncContextMonitor = false }) {
    const quota = this.getQuota(workspace);
    if (quota.used >= quota.maxAllowed) {
      const err = new Error(
        workspace.isPaid
          ? `Watchlist limit (${quota.maxAllowed}) reached for this workspace.`
          : `Free workspaces include ${quota.maxAllowed} watched competitor URL. Upgrade to Launch Pass ($9 one-time) or Pro ($19/mo) for unlimited monitoring.`
      );
      err.status = 402;
      err.code = 'PLAN_LIMIT_REACHED';
      throw err;
    }

    const safeTarget = await validatePublicUrl(url, { resolveDns: this.resolveDns });
    const cleanName = (name || safeTarget.domain).trim().slice(0, 120);
    const freq = Math.min(168, Math.max(1, Number.parseInt(frequencyHours, 10) || 24));

    let contextMonitorId = null;
    if (syncContextMonitor && workspace.isPaid && this.contextClient.hasApiKey) {
      try {
        const res = await this.contextClient.createMonitor({
          name: `RivalPulse: ${cleanName}`,
          url: safeTarget.url,
          webhookUrl: workspace.webhookUrl || undefined,
          frequency: freq,
          unit: 'hours',
        });
        contextMonitorId = res?.monitor?.id || null;
      } catch {
        // Non-blocking: local SQLite watchlist still works even if remote monitor fails
      }
    }

    const item = this.store.createWatchItem(workspace.id, {
      name: cleanName,
      domain: safeTarget.domain,
      url: safeTarget.url,
      frequencyHours: freq,
      contextMonitorId,
    });

    // Capture initial baseline snapshot immediately
    const scanResult = await this.scanWatchItem(workspace, item.id, { sendAlert: false });
    return {
      watch: this.store.listWatchlist(workspace.id).find((w) => w.id === item.id) || item,
      baseline: scanResult.snapshot,
    };
  }

  async scanWatchItem(workspace, watchId, { sendAlert = true } = {}) {
    const item = this.store.getWatchItem(workspace.id, watchId);
    if (!item) {
      const err = new Error('Watchlist item not found.');
      err.status = 404;
      throw err;
    }

    const safeTarget = await validatePublicUrl(item.url, { resolveDns: this.resolveDns });
    const previousSnapshots = this.store.listSnapshots(item.id, 1);
    const previous = previousSnapshots[0]?.extracted || null;

    const scrape = await this.contextClient.scrapePage(safeTarget.url, {
      mainContentOnly: true,
      fresh: true,
    });

    if (!scrape.ok) {
      this.store.updateWatchStatus(item.id, {
        lastCheckedAt: new Date().toISOString(),
        lastStatus: `error:${scrape.errorCode || 'scrape_failed'}`,
      });
      const err = new Error(scrape.errorMessage || `Failed to scan ${safeTarget.url}`);
      err.status = scrape.errorCode === 'KEYLESS_LIMIT_REACHED' ? 429 : 502;
      throw err;
    }

    const observedAt = new Date().toISOString();
    const isPricingPage = /pricing|plans|billing/i.test(safeTarget.pathname);
    const extracted = extractCompetitorIntelligence({
      domain: safeTarget.domain,
      url: scrape.finalUrl || safeTarget.url,
      pricingUrl: isPricingPage ? scrape.finalUrl || safeTarget.url : null,
      homepageMarkdown: isPricingPage ? '' : scrape.markdown,
      pricingMarkdown: isPricingPage ? scrape.markdown : '',
      searchResults: [],
      brand: null,
      observedAt,
      contextMeta: {
        mode: this.contextClient.mode,
        requestIds: { scrape: scrape.requestId },
      },
    });

    const diff = computeSnapshotDiff(previous, extracted);
    const snapshot = this.store.saveSnapshot(item.id, {
      fetchedAt: observedAt,
      finalUrl: scrape.finalUrl || safeTarget.url,
      contentHash: extracted.contentHash,
      markdownExcerpt: extracted.markdownExcerpt,
      extracted,
      diff,
      hasChanges: diff.hasChanges,
    });

    this.store.updateWatchStatus(item.id, {
      lastCheckedAt: observedAt,
      lastChangeAt: diff.hasChanges ? observedAt : null,
      lastStatus: diff.hasChanges ? `changed:${diff.severity}` : 'unchanged',
    });

    let webhookDelivery = null;
    if (sendAlert && diff.hasChanges && workspace.isPaid && workspace.webhookUrl) {
      webhookDelivery = await this.dispatchWebhookAlert(workspace.webhookUrl, {
        watch: item,
        snapshot,
        diff,
      });
    }

    return {
      watch: this.store.listWatchlist(workspace.id).find((w) => w.id === item.id),
      snapshot,
      diff,
      webhookDelivery,
    };
  }

  /**
   * Formats and dispatches an SSRF-checked JSON webhook alert compatible with
   * Slack Incoming Webhooks, Discord Webhooks, and generic automation endpoints.
   */
  async dispatchWebhookAlert(webhookUrl, { watch, snapshot, diff, isTest = false }) {
    const safeHook = await validatePublicUrl(webhookUrl, { resolveDns: this.resolveDns });

    const headline = isTest
      ? `[RivalPulse Test Alert] Webhook verified for ${watch?.domain || 'your workspace'}`
      : `[RivalPulse ${diff.severity.toUpperCase()}] Change detected on ${watch.name} (${watch.domain})`;

    const bodyText = isTest
      ? 'Your RivalPulse competitor pricing & changelog alert channel is connected and ready.'
      : diff.summary;

    const payload = {
      event: isTest ? 'rivalpulse.webhook.test' : 'rivalpulse.competitor.changed',
      timestamp: new Date().toISOString(),
      // Slack Incoming Webhook compatibility
      text: `${headline}\n${bodyText}\nSource: ${watch?.url || this.config.baseUrl}`,
      // Discord Webhook compatibility
      content: `**${headline}**\n${bodyText}\n<${watch?.url || this.config.baseUrl}>`,
      embeds: [
        {
          title: headline,
          description: bodyText,
          url: watch?.url || this.config.baseUrl,
          color: diff?.severity === 'pricing_alert' ? 15158332 : 5195493,
          timestamp: new Date().toISOString(),
        },
      ],
      data: {
        competitor: watch?.name || null,
        domain: watch?.domain || null,
        url: watch?.url || null,
        severity: diff?.severity || 'test',
        summary: bodyText,
        pricingChanges: diff?.pricingChanges || null,
        positioningChanges: diff?.positioningChanges || null,
        snapshotId: snapshot?.id || null,
      },
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await this.fetch(safeHook.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'RivalPulse-Alerts/1.0',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      return {
        ok: response.ok,
        status: response.status,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: err.message,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
