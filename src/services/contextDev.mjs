import { extractCompetitorIntelligence } from '../utils/extractor.mjs';
import { validatePublicUrl } from '../utils/ssrf.mjs';

const DEFAULT_TIMEOUT_MS = 25000;

export class ContextDevClient {
  constructor({ apiKey = '', apiBase = 'https://api.context.dev/v1', fetchImpl = fetch } = {}) {
    this.apiKey = (apiKey || '').trim();
    this.apiBase = apiBase.replace(/\/+$/, '');
    this.fetch = fetchImpl;
  }

  get hasApiKey() {
    return Boolean(this.apiKey);
  }

  get mode() {
    return this.hasApiKey ? 'authenticated' : 'keyless';
  }

  #headers() {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'RivalPulse/1.0 (https://rivalpulse.app)',
    };
    if (this.hasApiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  async #request(method, endpointPath, body = undefined, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const url = `${this.apiBase}${endpointPath}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await this.fetch(url, {
        method,
        headers: this.#headers(),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = { raw: text };
      }

      if (!response.ok) {
        const errorCode = data?.error_code || data?.code || `HTTP_${response.status}`;
        const message =
          data?.message ||
          data?.error ||
          `Context.dev ${endpointPath} failed with HTTP ${response.status}`;
        const err = new Error(message);
        err.status = response.status;
        err.errorCode = errorCode;
        err.retryAfter = response.headers.get('retry-after');
        err.details = data;
        throw err;
      }

      return {
        data,
        requestId: response.headers.get('x-request-id') || data?.request_id || null,
        rateLimitRemaining: response.headers.get('x-ratelimit-remaining'),
      };
    } catch (err) {
      if (err.name === 'AbortError') {
        const timeoutErr = new Error(`Context.dev ${endpointPath} timed out after ${timeoutMs}ms.`);
        timeoutErr.status = 504;
        timeoutErr.errorCode = 'TIMEOUT';
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * POST https://api.context.dev/v1/web/scrape
   * Works without an API key for Markdown/HTML + mainContentOnly.
   * When CONTEXT_DEV_API_KEY is set, also supports fresh maxAgeMs and tags.
   */
  async scrapePage(url, { mainContentOnly = true, fresh = false } = {}) {
    const payload = {
      url,
      formats: { markdown: true },
      sharedParams: { mainContentOnly },
    };

    if (this.hasApiKey) {
      if (fresh) payload.maxAgeMs = 0;
      payload.tags = ['rivalpulse'];
    }

    const { data, requestId } = await this.#request('POST', '/web/scrape', payload);
    const markdownOk = Boolean(data?.markdown?.success && typeof data.markdown.data === 'string');

    return {
      ok: markdownOk,
      finalUrl: data?.url || url,
      markdown: markdownOk ? data.markdown.data : '',
      errorCode: markdownOk ? null : data?.markdown?.error_code || 'SCRAPE_EMPTY',
      errorMessage: markdownOk ? null : data?.markdown?.message || 'Unable to extract Markdown.',
      requestId: requestId || data?.request_id || null,
      cacheAgeMs: data?.cache_metadata?.age_ms ?? null,
      creditsConsumed: data?.key_metadata?.credits_consumed ?? 0,
    };
  }

  /**
   * POST https://api.context.dev/v1/search
   * Keyless supports `index: { id: "web", includeDomains?, excludeDomains?, languages? }` (up to 10 results).
   * Authenticated also supports `news` index.
   */
  async searchWeb(query, { indexId = 'web', includeDomains = null, languages = ['en'] } = {}) {
    const resolvedIndexId = this.hasApiKey ? indexId : 'web';
    const index = { id: resolvedIndexId };

    if (resolvedIndexId === 'web') {
      if (Array.isArray(includeDomains) && includeDomains.length > 0) {
        index.includeDomains = includeDomains;
      }
      if (Array.isArray(languages) && languages.length > 0) {
        index.languages = languages;
      }
    } else if (resolvedIndexId === 'news') {
      if (Array.isArray(languages) && languages.length > 0) {
        index.languages = languages;
      }
    }

    const payload = { query, index };
    const { data, requestId } = await this.#request('POST', '/search', payload);

    return {
      ok: true,
      results: Array.isArray(data?.results) ? data.results : [],
      requestId: requestId || data?.request_id || null,
      creditsConsumed: data?.key_metadata?.credits_consumed ?? 0,
    };
  }

  /**
   * POST https://api.context.dev/v1/brand
   * Verified official Brand Intelligence endpoint (requires CONTEXT_DEV_API_KEY).
   */
  async retrieveBrand(domain) {
    if (!this.hasApiKey) {
      return {
        ok: false,
        skipped: true,
        reason: 'KEY_REQUIRED',
        brand: null,
      };
    }

    const { data, requestId } = await this.#request('POST', '/brand', {
      type: 'by_domain',
      domain,
    });

    return {
      ok: Boolean(data?.brand),
      skipped: false,
      partial: Boolean(data?.partial),
      brand: data?.brand || null,
      requestId: requestId || null,
    };
  }

  /**
   * POST https://api.context.dev/v1/web/answers
   * Verified structured research endpoint (requires CONTEXT_DEV_API_KEY).
   */
  async answerQuestion({ task, jsonFormat, mode = 'fast' }) {
    if (!this.hasApiKey) {
      return { ok: false, skipped: true, reason: 'KEY_REQUIRED', data: null };
    }

    const { data, requestId } = await this.#request(
      'POST',
      '/web/answers',
      {
        mode,
        task,
        json_format: jsonFormat,
      },
      45000
    );

    return {
      ok: true,
      data,
      requestId: requestId || null,
    };
  }

  /**
   * POST https://api.context.dev/v1/monitors
   * Verified Monitors API endpoint for continuous scheduled change detection (requires CONTEXT_DEV_API_KEY).
   */
  async createMonitor({
    name,
    url,
    webhookUrl,
    frequency = 6,
    unit = 'hours',
    changeDetection = 'exact',
    instructions = null,
  }) {
    if (!this.hasApiKey) {
      return { ok: false, skipped: true, reason: 'KEY_REQUIRED', monitor: null };
    }

    const target =
      changeDetection === 'semantic' && instructions
        ? { type: 'extract', url, instructions, max_pages: 5 }
        : { type: 'page', url };

    const body = {
      mode: 'web',
      name: String(name || url).slice(0, 200),
      target,
      change_detection: { type: changeDetection === 'semantic' ? 'semantic' : 'exact' },
      schedule: { type: 'interval', frequency, unit },
      ...(webhookUrl ? { webhook: { url: webhookUrl } } : {}),
    };

    const { data, requestId } = await this.#request('POST', '/monitors', body);
    return {
      ok: true,
      monitor: data,
      requestId: requestId || null,
    };
  }

  async deleteMonitor(monitorId) {
    if (!this.hasApiKey || !monitorId) return { ok: false, skipped: true };
    await this.#request('DELETE', `/monitors/${encodeURIComponent(monitorId)}`);
    return { ok: true };
  }

  /**
   * High-level live competitor audit pipeline:
   * 1. Runs Context.dev /v1/web/scrape + /v1/search in parallel (plus /v1/brand when API key is configured).
   * 2. If user submitted a root domain and search reveals a dedicated same-domain /pricing URL,
   *    scrapes that pricing page too for accurate tier extraction.
   * 3. Synthesizes structured pricing, positioning, launches, and counter-positioning insights.
   */
  async runCompetitorAudit(validatedTarget, { discoverPricing = true, resolveDns = true } = {}) {
    const { url, domain, pathname } = validatedTarget;
    const observedAt = new Date().toISOString();
    const isAlreadyPricingUrl = /pricing|plans|billing/i.test(pathname);

    const tasks = [
      this.scrapePage(url, { mainContentOnly: true }).catch((err) => ({
        ok: false,
        finalUrl: url,
        markdown: '',
        errorCode: err.errorCode || 'SCRAPE_FAILED',
        errorMessage: err.message,
      })),
      this.searchWeb(`${domain} pricing OR changelog OR launch`, {
        indexId: 'web',
      }).catch((err) => ({
        ok: false,
        results: [],
        errorCode: err.errorCode || 'SEARCH_FAILED',
        errorMessage: err.message,
      })),
      this.hasApiKey
        ? this.retrieveBrand(domain).catch((err) => ({
            ok: false,
            skipped: false,
            brand: null,
            errorMessage: err.message,
          }))
        : Promise.resolve({ ok: false, skipped: true, reason: 'KEY_REQUIRED', brand: null }),
    ];

    const [primaryScrape, searchRes, brandRes] = await Promise.all(tasks);

    // Discover dedicated same-domain pricing page from search results if auditing root homepage
    let pricingUrl = isAlreadyPricingUrl ? primaryScrape.finalUrl || url : null;
    let pricingScrape = null;

    if (discoverPricing && !isAlreadyPricingUrl && Array.isArray(searchRes.results)) {
      const pricingCandidate = searchRes.results.find((r) => {
        if (!r?.url) return false;
        try {
          const parsed = new URL(r.url);
          const candidateDomain = parsed.hostname.replace(/^www\./, '').toLowerCase();
          return (
            candidateDomain === domain &&
            /\/(pricing|plans)\b/i.test(parsed.pathname)
          );
        } catch {
          return false;
        }
      });

      if (pricingCandidate?.url) {
        try {
          const safePricing = await validatePublicUrl(pricingCandidate.url, { resolveDns });
          pricingScrape = await this.scrapePage(safePricing.url, { mainContentOnly: true });
          if (pricingScrape.ok) {
            pricingUrl = pricingScrape.finalUrl || safePricing.url;
          }
        } catch {
          // Keep primary scrape if pricing page discovery fails
        }
      }
    }

    const homepageMarkdown = isAlreadyPricingUrl ? '' : primaryScrape.markdown || '';
    const pricingMarkdown = isAlreadyPricingUrl
      ? primaryScrape.markdown || ''
      : pricingScrape?.markdown || '';

    const sourceStatus = {
      primaryScrape: primaryScrape.ok ? 'ok' : primaryScrape.errorCode || 'failed',
      primaryScrapeError: primaryScrape.ok ? null : primaryScrape.errorMessage || null,
      pricingScrape: pricingScrape
        ? pricingScrape.ok
          ? 'ok'
          : pricingScrape.errorCode || 'failed'
        : isAlreadyPricingUrl
          ? primaryScrape.ok
            ? 'ok'
            : 'failed'
          : 'not_needed',
      search: searchRes.ok ? 'ok' : searchRes.errorCode || 'failed',
      brand: brandRes.ok ? 'ok' : brandRes.skipped ? 'keyless_skipped' : 'failed',
    };

    if (!primaryScrape.ok && (!searchRes.results || searchRes.results.length === 0)) {
      const err = new Error(
        primaryScrape.errorMessage ||
          searchRes.errorMessage ||
          `Unable to retrieve live data for ${domain} via Context.dev.`
      );
      err.status = primaryScrape.errorCode === 'KEYLESS_LIMIT_REACHED' ? 429 : 502;
      err.errorCode = primaryScrape.errorCode || 'UPSTREAM_UNAVAILABLE';
      throw err;
    }

    return extractCompetitorIntelligence({
      domain,
      url: primaryScrape.finalUrl || url,
      pricingUrl,
      homepageMarkdown,
      pricingMarkdown,
      searchResults: searchRes.results || [],
      brand: brandRes.brand || null,
      observedAt,
      contextMeta: {
        mode: this.mode,
        sourceStatus,
        requestIds: {
          scrape: primaryScrape.requestId || null,
          pricingScrape: pricingScrape?.requestId || null,
          search: searchRes.requestId || null,
          brand: brandRes.requestId || null,
        },
        creditsConsumed:
          (primaryScrape.creditsConsumed || 0) +
          (pricingScrape?.creditsConsumed || 0) +
          (searchRes.creditsConsumed || 0),
      },
    });
  }
}
