import crypto from 'node:crypto';

const TIER_NAME_REGEX =
  /^(free|hobby|personal|starter|basic|essential|essentials|standard|core|plus|pro|professional|creator|indie|launch(?:\s+pass)?|team|teams|business|growth|scale|startup|company|organization|enterprise|custom|agency|ultimate|premium|developer|dev|pay as you go|usage)$/i;

const PRICE_REGEX =
  /(?:(US\$|\$|€|£|USD\s*|EUR\s*|GBP\s*)\s*(\d{1,5}(?:,\d{3})*(?:\.\d{1,2})?))(?:\s*(?:\/|\bper\b)\s*(user|seat|member|editor|agent|workspace|org|organization|team|month|mo|year|yr|quarter|week))?(?:\s*(?:\/|\bper\b)\s*(month|mo|year|yr|billed annually|billed monthly))?/i;

const CURRENCY_MAP = {
  $: 'USD',
  US$: 'USD',
  USD: 'USD',
  '€': 'EUR',
  EUR: 'EUR',
  '£': 'GBP',
  GBP: 'GBP',
};

function cleanInlineMarkdown(text) {
  if (!text) return '';
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function hashContent(text) {
  return crypto
    .createHash('sha256')
    .update(String(text || '').replace(/\s+/g, ' ').trim())
    .digest('hex')
    .slice(0, 16);
}

function detectBillingBasis(contextText) {
  const lower = contextText.toLowerCase();
  if (/billed\s+annually|per\s+year|\/\s*(?:yr|year)\b|annual(?:ly)?/.test(lower)) {
    if (/\/\s*(?:mo|month)\b|per\s+month/.test(lower)) {
      return 'monthly_equivalent_annual_commitment';
    }
    return 'annual';
  }
  if (/one[- ]?time|lifetime|single payment/.test(lower)) {
    return 'one_time';
  }
  if (/\/\s*(?:mo|month)\b|per\s+month|monthly/.test(lower)) {
    return 'monthly';
  }
  if (/custom|contact\s+(?:sales|us)|talk\s+to\s+sales|quote/.test(lower)) {
    return 'custom';
  }
  return null;
}

function detectUnit(contextText) {
  const lower = contextText.toLowerCase();
  if (/per\s+(?:active\s+)?user|\/\s*user\b/.test(lower)) return 'per user';
  if (/per\s+seat|\/\s*seat\b/.test(lower)) return 'per seat';
  if (/per\s+member|\/\s*member\b/.test(lower)) return 'per member';
  if (/per\s+editor|\/\s*editor\b/.test(lower)) return 'per editor';
  if (/per\s+workspace|\/\s*workspace\b/.test(lower)) return 'per workspace';
  if (/per\s+org(?:anization)?|\/\s*org\b/.test(lower)) return 'per organization';
  if (/per\s+team|\/\s*team\b/.test(lower)) return 'per team';
  if (/per\s+1,?000|per\s+credit|usage|metered/.test(lower)) return 'usage-based';
  return null;
}

function parsePriceFromText(text) {
  if (!text) return null;
  const cleaned = cleanInlineMarkdown(text);

  // Check explicit currency amount first
  const match = cleaned.match(PRICE_REGEX);
  if (match) {
    const rawSymbol = match[1].trim().toUpperCase();
    const currency = CURRENCY_MAP[rawSymbol] || 'USD';
    const numeric = Number.parseFloat(match[2].replace(/,/g, ''));
    if (Number.isFinite(numeric)) {
      const symbol = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
      const billingBasis = detectBillingBasis(cleaned);
      const unit = detectUnit(cleaned);
      const suffix =
        billingBasis === 'annual'
          ? '/yr'
          : billingBasis === 'monthly' || billingBasis === 'monthly_equivalent_annual_commitment'
            ? '/mo'
            : billingBasis === 'one_time'
              ? ' one-time'
              : '';
      return {
        amount: numeric,
        currency,
        billingBasis,
        unit,
        displayPrice: `${symbol}${numeric}${unit && unit.startsWith('per ') ? `/${unit.slice(4)}` : ''}${suffix}`,
        rawPriceExcerpt: match[0].trim(),
      };
    }
  }

  // Explicit free indicators -> amount 0 (distinct from unknown/custom!)
  if (/\b(?:free\s+forever|always\s+free|\$0|free\s+plan|free\s+tier|start\s+for\s+free)\b/i.test(cleaned)) {
    return {
      amount: 0,
      currency: 'USD',
      billingBasis: 'free',
      unit: null,
      displayPrice: '$0 (Free)',
      rawPriceExcerpt: 'Free',
    };
  }

  // Explicit custom/contact sales -> keep amount null per Context.dev competitor research guidance!
  if (/\b(custom\s+pricing|contact\s+sales|talk\s+to\s+sales|book\s+a\s+demo|custom\s+quote|let's\s+talk)\b/i.test(cleaned)) {
    return {
      amount: null,
      currency: null,
      billingBasis: 'custom',
      unit: detectUnit(cleaned),
      displayPrice: 'Custom / Contact Sales',
      rawPriceExcerpt: 'Custom',
    };
  }

  return null;
}

/**
 * Extracts structured pricing tiers from Markdown content.
 * Keeps unknown prices as null ("Not stated" / "Custom"), never fabricating $0.
 */
export function extractPricingTiers(markdown, { sourceUrl = '', observedAt = new Date().toISOString() } = {}) {
  if (!markdown || typeof markdown !== 'string') return [];

  const lines = markdown.split(/\r?\n/);
  const tiers = [];
  const seenNames = new Set();

  // Pass 1: Heading-anchored tier extraction (most accurate for modern SaaS pricing pages)
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    let headingText = null;
    const hMatch = rawLine.match(/^#{1,5}\s+(.+)$/);
    if (hMatch) {
      headingText = cleanInlineMarkdown(hMatch[1]);
    } else if (/^\*\*([A-Za-z][A-Za-z0-9\s-]{1,28})\*\*$/.test(rawLine)) {
      headingText = cleanInlineMarkdown(rawLine);
    }

    if (!headingText) continue;

    // Normalize e.g. "Pro Plan" -> "Pro", "Starter — $19/mo" -> "Starter"
    const candidateName = headingText
      .split(/[—–|:$]/)[0]
      .replace(/\b(plan|tier|edition)\b/gi, '')
      .trim();

    if (!candidateName || candidateName.length > 32) continue;
    const isKnownTier = TIER_NAME_REGEX.test(candidateName);

    // Inspect window of next 14 lines (stopping at next heading of same/higher level)
    const windowLines = [rawLine];
    const highlights = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 18); j++) {
      const next = lines[j].trim();
      if (!next) continue;
      if (/^#{1,4}\s+/.test(next)) break;
      windowLines.push(next);
      if (/^[-*•✓✔]\s+/.test(next)) {
        const bullet = cleanInlineMarkdown(next.replace(/^[-*•✓✔]\s+/, ''));
        if (bullet.length >= 4 && bullet.length <= 120 && highlights.length < 5) {
          highlights.push(bullet);
        }
      }
    }

    const windowText = windowLines.join(' \n ');
    const parsedPrice = parsePriceFromText(windowText);

    // Accept if it's a recognized tier name OR if a heading contains/is immediately followed by an explicit price
    if (
      (isKnownTier && (parsedPrice || highlights.length > 0)) ||
      (parsedPrice && parsedPrice.amount !== null && candidateName.split(/\s+/).length <= 3)
    ) {
      const key = candidateName.toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);

      const finalPrice =
        parsedPrice ||
        (/^free|hobby$/i.test(candidateName)
          ? {
              amount: 0,
              currency: 'USD',
              billingBasis: 'free',
              unit: null,
              displayPrice: '$0 (Free)',
              rawPriceExcerpt: 'Free',
            }
          : /^enterprise|custom$/i.test(candidateName)
            ? {
                amount: null,
                currency: null,
                billingBasis: 'custom',
                unit: null,
                displayPrice: 'Custom / Contact Sales',
                rawPriceExcerpt: 'Custom',
              }
            : {
                amount: null,
                currency: null,
                billingBasis: null,
                unit: null,
                displayPrice: 'Not stated',
                rawPriceExcerpt: null,
              });

      tiers.push({
        plan: candidateName,
        amount: finalPrice.amount,
        currency: finalPrice.currency,
        billingBasis: finalPrice.billingBasis,
        unit: finalPrice.unit,
        displayPrice: finalPrice.displayPrice,
        highlights,
        sourceUrl,
        observedAt,
      });
    }
  }

  // Pass 2: Markdown table row pricing fallback (e.g. "| Pro | $19/mo | Unlimited |")
  if (tiers.length === 0) {
    for (const line of lines) {
      if (!line.includes('|')) continue;
      const cells = line
        .split('|')
        .map((c) => cleanInlineMarkdown(c))
        .filter(Boolean);
      if (cells.length < 2) continue;
      const name = cells[0].replace(/\b(plan|tier)\b/gi, '').trim();
      if (!name || name.length > 28 || /^[-:]+$/.test(name)) continue;
      const priceInfo = parsePriceFromText(cells.slice(1).join(' '));
      if (priceInfo && (TIER_NAME_REGEX.test(name) || priceInfo.amount !== null)) {
        const key = name.toLowerCase();
        if (seenNames.has(key)) continue;
        seenNames.add(key);
        tiers.push({
          plan: name,
          amount: priceInfo.amount,
          currency: priceInfo.currency,
          billingBasis: priceInfo.billingBasis,
          unit: priceInfo.unit,
          displayPrice: priceInfo.displayPrice,
          highlights: cells.slice(2, 5).filter((c) => c.length > 3),
          sourceUrl,
          observedAt,
        });
      }
    }
  }

  // Pass 3: Inline price mention fallback if page mentions prices without tier headings
  if (tiers.length === 0) {
    const inlineMatches = [];
    for (const line of lines) {
      const cleaned = cleanInlineMarkdown(line);
      if (cleaned.length < 4 || cleaned.length > 180) continue;
      if (/\$|\€|\£/.test(cleaned)) {
        const parsed = parsePriceFromText(cleaned);
        if (parsed && parsed.amount !== null) {
          const dup = inlineMatches.some(
            (m) => m.amount === parsed.amount && m.currency === parsed.currency
          );
          if (!dup && inlineMatches.length < 4) {
            inlineMatches.push({
              plan: `Detected Price #${inlineMatches.length + 1}`,
              amount: parsed.amount,
              currency: parsed.currency,
              billingBasis: parsed.billingBasis,
              unit: parsed.unit,
              displayPrice: parsed.displayPrice,
              highlights: [cleaned.slice(0, 110)],
              sourceUrl,
              observedAt,
            });
          }
        }
      }
    }
    tiers.push(...inlineMatches);
  }

  return tiers.slice(0, 8);
}

/**
 * Extracts positioning headlines, subheadlines, value pillars, CTAs, and proof signals.
 */
export function extractPositioning(markdown, fallbackTitle = '') {
  if (!markdown || typeof markdown !== 'string') {
    return {
      headline: fallbackTitle || null,
      subheadline: null,
      valuePillars: [],
      ctas: [],
      proofSignals: [],
      changelogUrls: [],
    };
  }

  const lines = markdown.split(/\r?\n/);
  let headline = null;
  let subheadline = null;
  const valuePillars = [];
  const ctas = [];
  const proofSignals = [];
  const changelogUrls = [];

  const ctaRegex =
    /\[((?:get started|start(?: for)? free|try(?: it)? free|sign up|book(?: a)? demo|request(?: a)? demo|talk to sales|contact sales|upgrade|buy now|start building|deploy now|view pricing|see pricing)[^\]]{0,32})\]\(([^)]+)\)/gi;

  const changelogLinkRegex =
    /\[([^\]]{2,60})\]\((https?:\/\/[^\s)]*(?:changelog|releases|updates|whats-new|blog)[^\s)]*)\)/gi;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;

    // Extract CTAs
    for (const m of raw.matchAll(ctaRegex)) {
      const label = cleanInlineMarkdown(m[1]);
      if (label && !ctas.includes(label) && ctas.length < 6) {
        ctas.push(label);
      }
    }

    // Extract changelog/release URLs
    for (const m of raw.matchAll(changelogLinkRegex)) {
      const url = m[2].trim();
      if (!changelogUrls.includes(url) && changelogUrls.length < 5) {
        changelogUrls.push(url);
      }
    }

    // Primary H1 headline
    if (!headline && /^#\s+(.+)$/.test(raw)) {
      const h1 = cleanInlineMarkdown(raw.replace(/^#\s+/, ''));
      if (h1.length >= 4 && h1.length <= 160) {
        headline = h1;
        // Look ahead for subheadline paragraph
        for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
          const next = lines[j].trim();
          if (!next || next.startsWith('#') || next.startsWith('!') || next.startsWith('[')) continue;
          const cleaned = cleanInlineMarkdown(next);
          if (cleaned.length >= 20 && cleaned.length <= 280) {
            subheadline = cleaned;
            break;
          }
        }
        continue;
      }
    }

    // Secondary H2/H3 value pillars
    if (/^#{2,3}\s+(.+)$/.test(raw)) {
      const text = cleanInlineMarkdown(raw.replace(/^#{2,3}\s+/, ''));
      if (
        text.length >= 8 &&
        text.length <= 100 &&
        !TIER_NAME_REGEX.test(text) &&
        !/^(pricing|faq|frequently asked|footer|legal|company|product|resources)$/i.test(text) &&
        !valuePillars.includes(text) &&
        valuePillars.length < 6
      ) {
        valuePillars.push(text);
      }
    }

    // Social proof / trust signals (SOC 2, HIPAA, customer counts, uptime)
    const cleanedLine = cleanInlineMarkdown(raw);
    if (
      cleanedLine.length >= 10 &&
      cleanedLine.length <= 160 &&
      /(?:soc\s*2|iso\s*27001|hipaa|gdpr|99\.9\d?%|fortune\s*500|\d{1,3}[,+kKmM]\+?\s+(?:teams|companies|developers|customers|users|organizations))/i.test(
        cleanedLine
      )
    ) {
      if (!proofSignals.includes(cleanedLine) && proofSignals.length < 5) {
        proofSignals.push(cleanedLine);
      }
    }
  }

  if (!headline && fallbackTitle) {
    headline = fallbackTitle;
  }

  return {
    headline,
    subheadline,
    valuePillars,
    ctas,
    proofSignals,
    changelogUrls,
  };
}

/**
 * Automated strategic analysis — explicitly separated from sourced facts.
 */
export function buildStrategicAnalysis({ domain, pricingTiers, positioning, recentSignals }) {
  const amounts = pricingTiers
    .map((t) => t.amount)
    .filter((a) => typeof a === 'number' && Number.isFinite(a));
  const hasFree = pricingTiers.some((t) => t.amount === 0 || t.billingBasis === 'free');
  const hasCustom = pricingTiers.some((t) => t.billingBasis === 'custom' || t.amount === null);
  const hasSeat = pricingTiers.some((t) => t.unit && /user|seat|member|editor/i.test(t.unit));
  const hasUsage = pricingTiers.some((t) => t.unit && /usage/i.test(t.unit));
  const paidAmounts = amounts.filter((a) => a > 0).sort((a, b) => a - b);
  const entryPaidPrice = paidAmounts.length > 0 ? paidAmounts[0] : null;

  let pricingMotion = 'Undetermined (verify pricing page directly)';
  if (hasFree && hasCustom) {
    pricingMotion = 'Hybrid PLG Freemium + Enterprise Sales-Led';
  } else if (hasFree) {
    pricingMotion = 'Self-Serve Product-Led Freemium';
  } else if (hasCustom && paidAmounts.length === 0) {
    pricingMotion = 'Enterprise Quote / Sales-Led';
  } else if (paidAmounts.length > 0) {
    pricingMotion = hasSeat
      ? 'Paid Seat-Based SaaS'
      : hasUsage
        ? 'Usage-Metered SaaS'
        : 'Tiered Flat-Rate SaaS';
  }

  const counterAngles = [];
  if (hasSeat) {
    counterAngles.push(
      `Per-seat expansion friction: ${domain} scales cost per user/seat. Counter-position with flat team pricing or unlimited viewer seats.`
    );
  }
  if (hasCustom) {
    counterAngles.push(
      `Opaque enterprise tier: ${domain} gates top-tier pricing behind sales calls. Win mid-market buyers with transparent self-serve pricing and instant checkout.`
    );
  }
  if (entryPaidPrice !== null && entryPaidPrice >= 20) {
    counterAngles.push(
      `Price anchor opportunity: Entry paid tier starts around $${entryPaidPrice}. A lower-friction Launch Pass or starter tier can capture cost-sensitive switchers.`
    );
  }
  if (!hasFree && pricingTiers.length > 0) {
    counterAngles.push(
      `No clear free entry tier detected: Offer a live no-signup sandbox or free tier to undercut evaluation friction.`
    );
  }
  if (recentSignals.length > 0) {
    counterAngles.push(
      `Active launch velocity (${recentSignals.length} live web signals indexed): Watch their changelog weekly to match high-demand capabilities rapidly.`
    );
  }
  if (counterAngles.length === 0) {
    counterAngles.push(
      `Add ${domain}'s dedicated /pricing and /changelog URLs to your Watchlist so RivalPulse captures exact price deltas on future updates.`
    );
  }

  return {
    disclaimer: 'Automated interpretation derived from sourced page facts — verify commercial terms at source URLs.',
    pricingMotion,
    hasFreeTier: hasFree,
    hasEnterpriseSalesMotion: hasCustom,
    entryPaidPrice,
    signalVelocity: recentSignals.length >= 5 ? 'High' : recentSignals.length >= 2 ? 'Moderate' : 'Low',
    counterPositioningAngles: counterAngles,
    headlineWordCount: positioning.headline ? positioning.headline.split(/\s+/).length : 0,
  };
}

/**
 * Full competitor intelligence synthesis combining scraped homepage, pricing page,
 * live Context.dev search results, and optional Context.dev Brand Intelligence data.
 */
export function extractCompetitorIntelligence({
  domain,
  url,
  pricingUrl = null,
  homepageMarkdown = '',
  pricingMarkdown = '',
  searchResults = [],
  brand = null,
  contextMeta = {},
  observedAt = new Date().toISOString(),
}) {
  const primaryPricingSource = pricingMarkdown ? pricingUrl || url : url;
  const pricingTiersFromPricingPage = pricingMarkdown
    ? extractPricingTiers(pricingMarkdown, { sourceUrl: primaryPricingSource, observedAt })
    : [];
  const pricingTiersFromHome =
    pricingTiersFromPricingPage.length > 0
      ? pricingTiersFromPricingPage
      : extractPricingTiers(homepageMarkdown, { sourceUrl: url, observedAt });

  const positioning = extractPositioning(homepageMarkdown || pricingMarkdown, brand?.name || domain);

  const recentSignals = (searchResults || []).slice(0, 8).map((item) => ({
    title: item.title || item.url,
    url: item.url,
    description: item.description || '',
    publishedAt: item.published_at || null,
    category: /pricing|plan|billing|cost/i.test(`${item.title} ${item.url}`)
      ? 'pricing'
      : /changelog|release|launch|announc|what.?s-new/i.test(`${item.title} ${item.url}`)
        ? 'launch'
        : 'market',
  }));

  const normalizedBrand = brand
    ? {
        source: 'context.dev/v1/brand',
        name: brand.name || domain,
        domain: brand.domain || domain,
        slogan: brand.slogan || positioning.headline || null,
        description: brand.description || positioning.subheadline || null,
        logoLight: brand.logo?.light?.url || brand.icon?.light?.url || null,
        logoDark: brand.logo?.dark?.url || brand.icon?.dark?.url || null,
        colors: {
          primary: brand.colors?.primary || null,
          background: brand.colors?.background || null,
          text: brand.colors?.text || null,
          palette: Array.isArray(brand.colors?.palette) ? brand.colors.palette.slice(0, 8) : [],
        },
        fonts: Array.isArray(brand.fonts) ? brand.fonts.slice(0, 5).map((f) => f.family) : [],
      }
    : {
        source: 'derived-keyless',
        name: domain.split('.')[0].replace(/^\w/, (c) => c.toUpperCase()),
        domain,
        slogan: positioning.headline || null,
        description: positioning.subheadline || null,
        logoLight: null,
        logoDark: null,
        colors: { primary: null, background: null, text: null, palette: [] },
        fonts: [],
      };

  const analysis = buildStrategicAnalysis({
    domain,
    pricingTiers: pricingTiersFromHome,
    positioning,
    recentSignals,
  });

  const combinedText = [homepageMarkdown, pricingMarkdown].filter(Boolean).join('\n\n');

  return {
    domain,
    url,
    pricingUrl: pricingUrl || null,
    observedAt,
    contentHash: hashContent(combinedText || domain),
    contextMeta,
    brand: normalizedBrand,
    pricingTiers: pricingTiersFromHome,
    positioning,
    recentSignals,
    analysis,
    markdownExcerpt: (pricingMarkdown || homepageMarkdown || '').slice(0, 4000),
  };
}

/**
 * Computes structured pricing, positioning, and line-level diffs between two snapshots.
 */
export function computeSnapshotDiff(previous, current) {
  if (!previous) {
    return {
      hasChanges: false,
      severity: 'baseline',
      summary: 'Initial baseline snapshot captured.',
      pricingChanges: { added: [], removed: [], modified: [] },
      positioningChanges: [],
      addedLines: [],
      removedLines: [],
    };
  }

  const prevTiers = new Map(
    (previous.pricingTiers || []).map((t) => [t.plan.toLowerCase(), t])
  );
  const currTiers = new Map(
    (current.pricingTiers || []).map((t) => [t.plan.toLowerCase(), t])
  );

  const added = [];
  const removed = [];
  const modified = [];

  for (const [key, tier] of currTiers.entries()) {
    if (!prevTiers.has(key)) {
      added.push(tier);
    } else {
      const oldTier = prevTiers.get(key);
      if (
        oldTier.amount !== tier.amount ||
        oldTier.displayPrice !== tier.displayPrice ||
        oldTier.billingBasis !== tier.billingBasis
      ) {
        modified.push({
          plan: tier.plan,
          previousPrice: oldTier.displayPrice,
          currentPrice: tier.displayPrice,
          previousAmount: oldTier.amount,
          currentAmount: tier.amount,
          delta:
            typeof oldTier.amount === 'number' && typeof tier.amount === 'number'
              ? Number((tier.amount - oldTier.amount).toFixed(2))
              : null,
        });
      }
    }
  }

  for (const [key, oldTier] of prevTiers.entries()) {
    if (!currTiers.has(key)) {
      removed.push(oldTier);
    }
  }

  const positioningChanges = [];
  if ((previous.positioning?.headline || '') !== (current.positioning?.headline || '')) {
    positioningChanges.push({
      field: 'headline',
      before: previous.positioning?.headline || null,
      after: current.positioning?.headline || null,
    });
  }
  if ((previous.positioning?.subheadline || '') !== (current.positioning?.subheadline || '')) {
    positioningChanges.push({
      field: 'subheadline',
      before: previous.positioning?.subheadline || null,
      after: current.positioning?.subheadline || null,
    });
  }

  // Normalized line-level diff for readable copy changes
  const normLines = (text) =>
    String(text || '')
      .split(/\r?\n/)
      .map((l) => cleanInlineMarkdown(l))
      .filter((l) => l.length >= 6);

  const prevSet = new Set(normLines(previous.markdownExcerpt));
  const currSet = new Set(normLines(current.markdownExcerpt));

  const addedLines = [...currSet].filter((l) => !prevSet.has(l)).slice(0, 15);
  const removedLines = [...prevSet].filter((l) => !currSet.has(l)).slice(0, 15);

  const hasPricingChanges = added.length > 0 || removed.length > 0 || modified.length > 0;
  const hasPositioningChanges = positioningChanges.length > 0;
  const hasCopyChanges = addedLines.length > 0 || removedLines.length > 0;
  const hasChanges = hasPricingChanges || hasPositioningChanges || hasCopyChanges;

  let severity = 'none';
  if (hasPricingChanges) severity = 'pricing_alert';
  else if (hasPositioningChanges) severity = 'major';
  else if (hasCopyChanges) severity = 'minor';

  const parts = [];
  if (modified.length > 0) {
    parts.push(
      `${modified.length} pricing tier change${modified.length > 1 ? 's' : ''} (${modified
        .map((m) => `${m.plan}: ${m.previousPrice} -> ${m.currentPrice}`)
        .join(', ')})`
    );
  }
  if (added.length > 0) {
    parts.push(`${added.length} new tier${added.length > 1 ? 's' : ''} (${added.map((a) => a.plan).join(', ')})`);
  }
  if (removed.length > 0) {
    parts.push(`${removed.length} removed tier${removed.length > 1 ? 's' : ''} (${removed.map((r) => r.plan).join(', ')})`);
  }
  if (hasPositioningChanges) {
    parts.push(`headline/positioning copy updated`);
  }
  if (parts.length === 0 && hasCopyChanges) {
    parts.push(`${addedLines.length} lines added, ${removedLines.length} lines removed`);
  }

  return {
    hasChanges,
    severity,
    summary: hasChanges ? parts.join(' • ') : 'No material pricing or positioning changes detected.',
    pricingChanges: { added, removed, modified },
    positioningChanges,
    addedLines,
    removedLines,
  };
}

/**
 * Generates an executive-ready Markdown Competitor Dossier.
 */
export function buildMarkdownDossier(audit) {
  const lines = [
    `# Competitor Intelligence Dossier: ${audit.brand?.name || audit.domain}`,
    '',
    `- **Domain:** ${audit.domain}`,
    `- **Audited URL:** ${audit.url}`,
    ...(audit.pricingUrl ? [`- **Pricing Page:** ${audit.pricingUrl}`] : []),
    `- **Observed At:** ${audit.observedAt}`,
    `- **Intelligence Engine:** RivalPulse (Powered by Context.dev — ${audit.contextMeta?.mode || 'keyless'})`,
    '',
    '## 1. Sourced Pricing Matrix',
    '',
  ];

  if (audit.pricingTiers?.length > 0) {
    lines.push('| Plan | Displayed Price | Billing Basis | Unit | Key Highlights | Source |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const tier of audit.pricingTiers) {
      const highlights = (tier.highlights || []).slice(0, 2).join('; ').replace(/\|/g, '/') || '—';
      lines.push(
        `| ${tier.plan} | ${tier.displayPrice} | ${tier.billingBasis || 'Not stated'} | ${tier.unit || '—'} | ${highlights} | [Source](${tier.sourceUrl || audit.url}) |`
      );
    }
  } else {
    lines.push('_No explicit public pricing tiers were detected on the scraped page. Add the dedicated `/pricing` URL to your Watchlist for targeted extraction._');
  }

  lines.push('', '## 2. Positioning & Messaging (Sourced Facts)', '');
  lines.push(`- **Primary Headline:** ${audit.positioning?.headline || 'Not detected'}`);
  if (audit.positioning?.subheadline) {
    lines.push(`- **Subheadline:** ${audit.positioning.subheadline}`);
  }
  if (audit.positioning?.ctas?.length) {
    lines.push(`- **Primary CTAs:** ${audit.positioning.ctas.join(', ')}`);
  }
  if (audit.positioning?.valuePillars?.length) {
    lines.push('- **Key Value Pillars:**');
    for (const pillar of audit.positioning.valuePillars) {
      lines.push(`  - ${pillar}`);
    }
  }
  if (audit.positioning?.proofSignals?.length) {
    lines.push('- **Trust & Proof Signals:**');
    for (const sig of audit.positioning.proofSignals) {
      lines.push(`  - ${sig}`);
    }
  }

  if (audit.brand?.source === 'context.dev/v1/brand') {
    lines.push('', '## 3. Brand Intelligence (Context.dev Brand API)', '');
    if (audit.brand.colors?.primary) lines.push(`- **Primary Color:** \`${audit.brand.colors.primary}\``);
    if (audit.brand.fonts?.length) lines.push(`- **Fonts:** ${audit.brand.fonts.join(', ')}`);
    if (audit.brand.logoLight) lines.push(`- **Logo (Light):** ${audit.brand.logoLight}`);
  }

  lines.push('', '## 4. Recent Launches & Market Signals', '');
  if (audit.recentSignals?.length) {
    for (const sig of audit.recentSignals) {
      const dateTag = sig.publishedAt ? ` (${sig.publishedAt.slice(0, 10)})` : '';
      lines.push(`- [${sig.title}](${sig.url})${dateTag}${sig.description ? ` — ${sig.description.slice(0, 160)}` : ''}`);
    }
  } else {
    lines.push('_No recent search signals returned._');
  }

  lines.push('', '## 5. Automated Competitive Analysis', '');
  lines.push(`> _${audit.analysis?.disclaimer || 'Automated interpretation — verify terms at source.'}_`);
  lines.push('');
  lines.push(`- **Detected Pricing Motion:** ${audit.analysis?.pricingMotion || 'Unknown'}`);
  lines.push(`- **Market Signal Velocity:** ${audit.analysis?.signalVelocity || 'Unknown'}`);
  if (audit.analysis?.counterPositioningAngles?.length) {
    lines.push('- **Counter-Positioning Playbook:**');
    for (const angle of audit.analysis.counterPositioningAngles) {
      lines.push(`  - ${angle}`);
    }
  }

  return lines.join('\n');
}

/**
 * Generates a side-by-side CSV Battlecard for multiple audited competitors.
 */
export function buildBattlecardCsv(audits) {
  const escapeCsv = (val) => {
    const str = String(val ?? '');
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'Domain',
    'Brand Name',
    'Observed At',
    'Pricing Motion',
    'Tier Count',
    'Entry Paid Price',
    'Pricing Summary',
    'Primary Headline',
    'Primary CTAs',
    'Source URL',
  ];

  const rows = [headers.map(escapeCsv).join(',')];

  for (const audit of audits) {
    const pricingSummary = (audit.pricingTiers || [])
      .map((t) => `${t.plan}: ${t.displayPrice}`)
      .join(' | ');
    rows.push(
      [
        audit.domain,
        audit.brand?.name || audit.domain,
        audit.observedAt,
        audit.analysis?.pricingMotion || '',
        (audit.pricingTiers || []).length,
        audit.analysis?.entryPaidPrice != null ? `$${audit.analysis.entryPaidPrice}` : 'Unknown',
        pricingSummary || 'None detected',
        audit.positioning?.headline || '',
        (audit.positioning?.ctas || []).join(' / '),
        audit.pricingUrl || audit.url,
      ]
        .map(escapeCsv)
        .join(',')
    );
  }

  return rows.join('\n');
}

/**
 * Generates a side-by-side Markdown Battlecard comparing multiple competitors.
 */
export function buildBattlecardMarkdown(audits) {
  const lines = [
    '# RivalPulse Competitive Battlecard',
    '',
    `Generated: ${new Date().toISOString()} • Powered by Context.dev`,
    '',
    '| Competitor | Pricing Motion | Entry Paid | Detected Tiers | Primary Headline | Source |',
    '| --- | --- | --- | --- | --- | --- |',
  ];

  for (const audit of audits) {
    const tiers = (audit.pricingTiers || [])
      .map((t) => `${t.plan} (${t.displayPrice})`)
      .join(', ')
      .replace(/\|/g, '/');
    const headline = (audit.positioning?.headline || '—').replace(/\|/g, '/').slice(0, 80);
    lines.push(
      `| **${audit.brand?.name || audit.domain}** (${audit.domain}) | ${audit.analysis?.pricingMotion || '—'} | ${audit.analysis?.entryPaidPrice != null ? `$${audit.analysis.entryPaidPrice}` : 'Custom / Unknown'} | ${tiers || '—'} | ${headline} | [Link](${audit.pricingUrl || audit.url}) |`
    );
  }

  return lines.join('\n');
}
