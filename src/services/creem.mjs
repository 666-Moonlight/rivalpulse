import crypto from 'node:crypto';

export const CREEM_PRODUCTS = {
  launch_pass: {
    external_id: 'rivalpulse-launch-pass',
    name: 'RivalPulse Launch Pass',
    description:
      'One-time Launch Pass for RivalPulse Competitor Intelligence Radar. Unlocks unlimited watched competitor URLs, full pricing & copy diff history, Markdown & CSV battlecard exports, and Slack/Discord webhook alerts.',
    price: 900,
    currency: 'USD',
    billing_type: 'onetime',
    tax_category: 'saas',
    tax_mode: 'exclusive',
    metadata: {
      plan: 'launch_pass',
      product_family: 'rivalpulse',
    },
  },
  pro_monthly: {
    external_id: 'rivalpulse-pro-monthly',
    name: 'RivalPulse Pro Monthly',
    description:
      'Monthly Pro subscription for RivalPulse Competitor Intelligence Radar. Includes unlimited competitor monitoring, pricing & changelog diff timelines, side-by-side battlecard exports, Slack/Discord alerts, and Context.dev Cloud Monitor sync.',
    price: 1900,
    currency: 'USD',
    billing_type: 'recurring',
    billing_period: 'every-month',
    tax_category: 'saas',
    tax_mode: 'exclusive',
    metadata: {
      plan: 'pro_monthly',
      product_family: 'rivalpulse',
    },
  },
};

export function resolveCreemApiBase(apiKey, explicitBase = '') {
  if (explicitBase) return explicitBase.replace(/\/+$/, '');
  if (typeof apiKey === 'string' && apiKey.trim().startsWith('creem_test_')) {
    return 'https://test-api.creem.io';
  }
  return 'https://api.creem.io';
}

/**
 * Verifies a Creem webhook HMAC-SHA256 signature against the exact raw request body
 * using constant-time comparison.
 */
export function verifyCreemSignature(rawBody, signatureHeader, secret) {
  if (!secret || typeof secret !== 'string' || !signatureHeader || typeof signatureHeader !== 'string') {
    return false;
  }
  const normalizedSig = signatureHeader.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedSig)) {
    return false;
  }
  const payloadBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''), 'utf8');
  const computedHex = crypto.createHmac('sha256', secret).update(payloadBuf).digest('hex');

  const computedBuf = Buffer.from(computedHex, 'utf8');
  const receivedBuf = Buffer.from(normalizedSig, 'utf8');
  if (computedBuf.length !== receivedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(computedBuf, receivedBuf);
}

export class CreemClient {
  constructor({
    apiKey = '',
    apiBase = '',
    paymentLinks = {},
    fetchImpl = fetch,
  } = {}) {
    this.apiKey = (apiKey || '').trim();
    this.apiBase = resolveCreemApiBase(this.apiKey, apiBase);
    this.mode = this.apiKey
      ? this.apiKey.startsWith('creem_test_')
        ? 'test'
        : 'live'
      : 'unconfigured';
    this.paymentLinks = {
      launch_pass: (paymentLinks.launch_pass || '').trim(),
      pro_monthly: (paymentLinks.pro_monthly || '').trim(),
    };
    this.fetch = fetchImpl;
  }

  get hasApiKey() {
    return Boolean(this.apiKey);
  }

  async #request(method, endpointPath, body = undefined) {
    if (!this.hasApiKey) {
      const err = new Error('CREEM_API_KEY is not configured.');
      err.status = 503;
      err.code = 'CREEM_NOT_CONFIGURED';
      throw err;
    }

    const url = `${this.apiBase}${endpointPath}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);

    try {
      const response = await this.fetch(url, {
        method,
        headers: {
          'x-api-key': this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'RivalPulse/1.0',
        },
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
        const msg = Array.isArray(data?.message)
          ? data.message.join('; ')
          : data?.message || data?.error || `Creem ${endpointPath} failed with HTTP ${response.status}`;
        const err = new Error(msg);
        err.status = response.status;
        err.traceId = data?.trace_id || null;
        err.details = data;
        throw err;
      }

      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Idempotent Catalog-as-Code upsert via external_id (POST /v1/products).
   */
  async upsertProduct(productSpec) {
    return this.#request('POST', '/v1/products', productSpec);
  }

  /**
   * Creates a hosted Creem Checkout session using product_external_id (same code in test and live!),
   * or falls back to static Creem Payment Links when CREEM_API_KEY is unset.
   */
  async createCheckout({ plan, workspaceId, email = '', baseUrl = 'http://localhost:8080', discountCode = '' }) {
    const spec = CREEM_PRODUCTS[plan];
    if (!spec) {
      const err = new Error(`Unknown plan "${plan}". Expected "launch_pass" or "pro_monthly".`);
      err.status = 400;
      throw err;
    }

    if (!this.hasApiKey) {
      const fallbackUrl = this.paymentLinks[plan];
      if (fallbackUrl) {
        return {
          mode: 'payment_link',
          checkoutUrl: fallbackUrl,
          checkoutId: null,
          productExternalId: spec.external_id,
        };
      }
      const err = new Error(
        'Creem checkout is not yet configured. Set CREEM_API_KEY (or CREEM_LINK_LAUNCH_PASS / CREEM_LINK_PRO_MONTHLY) in your environment.'
      );
      err.status = 503;
      err.code = 'CREEM_NOT_CONFIGURED';
      throw err;
    }

    const cleanBase = (baseUrl || '').replace(/\/+$/, '');
    let validSuccessUrl = null;
    try {
      const parsedBase = new URL(cleanBase);
      const host = parsedBase.hostname.toLowerCase();
      if (
        (parsedBase.protocol === 'https:' || parsedBase.protocol === 'http:') &&
        host !== 'localhost' &&
        !host.endsWith('.localhost') &&
        host !== '127.0.0.1' &&
        host.includes('.')
      ) {
        validSuccessUrl = `${cleanBase}/?checkout=success&plan=${encodeURIComponent(plan)}&workspace=${encodeURIComponent(workspaceId)}`;
      }
    } catch {
      // Omit invalid/non-public success_url
    }

    const payload = {
      product_external_id: spec.external_id,
      ...(validSuccessUrl ? { success_url: validSuccessUrl } : {}),
      metadata: {
        workspaceId,
        referenceId: workspaceId,
        plan,
      },
    };

    if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      payload.customer = { email: email.trim() };
    }
    if (discountCode && /^[A-Za-z0-9_-]{2,40}$/.test(discountCode.trim())) {
      payload.discount_code = discountCode.trim();
    }

    const checkout = await this.#request('POST', '/v1/checkouts', payload);
    return {
      mode: this.mode,
      checkoutUrl: checkout.checkout_url,
      checkoutId: checkout.id,
      productExternalId: spec.external_id,
    };
  }

  /**
   * Generates a short-lived Creem Customer Billing Portal link (POST /v1/customers/billing).
   * Per Creem security guidance, call on demand and never log the returned link.
   */
  async createCustomerPortal({ customerId, subscriptionId = null }) {
    if (!customerId) {
      const err = new Error('No Creem customer record is linked to this workspace yet.');
      err.status = 400;
      throw err;
    }
    const payload = {
      customer_id: customerId,
      ...(subscriptionId ? { subscription_id: subscriptionId } : {}),
    };
    const data = await this.#request('POST', '/v1/customers/billing', payload);
    return {
      portalUrl: data.customer_portal_link,
      expiresAt: data.expires_at,
    };
  }
}

function inferPlanFromEvent(obj, fallbackPlan = 'pro_monthly') {
  const metaPlan =
    obj?.metadata?.plan ||
    obj?.subscription?.metadata?.plan ||
    obj?.checkout?.metadata?.plan ||
    null;
  if (metaPlan === 'launch_pass' || metaPlan === 'pro_monthly') {
    return metaPlan;
  }

  const product = typeof obj?.product === 'object' && obj.product ? obj.product : null;
  if (product?.external_id === CREEM_PRODUCTS.launch_pass.external_id) return 'launch_pass';
  if (product?.external_id === CREEM_PRODUCTS.pro_monthly.external_id) return 'pro_monthly';
  if (product?.billing_type === 'onetime') return 'launch_pass';
  if (product?.billing_type === 'recurring') return 'pro_monthly';
  if (/launch\s*pass/i.test(product?.name || '')) return 'launch_pass';
  if (/pro/i.test(product?.name || '')) return 'pro_monthly';

  return fallbackPlan;
}

function extractEntityRefs(obj = {}) {
  const customerId =
    (typeof obj.customer === 'object' ? obj.customer?.id : obj.customer) ||
    obj.order?.customer ||
    obj.subscription?.customer ||
    obj.checkout?.customer?.id ||
    null;

  const customerEmail =
    (typeof obj.customer === 'object' ? obj.customer?.email : null) ||
    obj.checkout?.customer?.email ||
    null;

  const subscriptionId =
    (obj.object === 'subscription' ? obj.id : null) ||
    (typeof obj.subscription === 'object' ? obj.subscription?.id : obj.subscription) ||
    obj.checkout?.subscription?.id ||
    null;

  const productId =
    (typeof obj.product === 'object' ? obj.product?.id : obj.product) ||
    obj.order?.product ||
    obj.subscription?.product ||
    null;

  const workspaceId =
    obj.metadata?.workspaceId ||
    obj.metadata?.referenceId ||
    obj.subscription?.metadata?.workspaceId ||
    obj.subscription?.metadata?.referenceId ||
    obj.checkout?.metadata?.workspaceId ||
    obj.checkout?.metadata?.referenceId ||
    null;

  return {
    workspaceId,
    customerId,
    customerEmail,
    subscriptionId,
    productId,
  };
}

/**
 * Verifies signature, enforces evt_id idempotency, and applies workspace entitlement transitions.
 */
export function processCreemWebhook({ rawBody, signature, secret, store }) {
  if (!secret) {
    const err = new Error('CREEM_WEBHOOK_SECRET is not configured on the server.');
    err.status = 503;
    throw err;
  }

  if (!verifyCreemSignature(rawBody, signature, secret)) {
    const err = new Error('Invalid Creem webhook signature.');
    err.status = 401;
    throw err;
  }

  let event;
  try {
    const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
    event = JSON.parse(text);
  } catch {
    const err = new Error('Malformed JSON webhook payload.');
    err.status = 400;
    throw err;
  }

  const eventId = event?.id;
  const eventType = event?.eventType || event?.type;
  const obj = event?.object || {};

  if (!eventId || !eventType) {
    const err = new Error('Webhook payload is missing id or eventType.');
    err.status = 400;
    throw err;
  }

  // Idempotency check by Creem event ID (evt_...)
  if (store.hasProcessedWebhookEvent(eventId)) {
    return {
      received: true,
      duplicate: true,
      eventId,
      eventType,
      action: 'ignored_duplicate',
    };
  }

  const refs = extractEntityRefs(obj);
  let workspace = refs.workspaceId ? store.ensureWorkspace(refs.workspaceId) : null;
  if (!workspace) {
    workspace = store.findWorkspaceByCreemIds({
      customerId: refs.customerId,
      subscriptionId: refs.subscriptionId,
      email: refs.customerEmail,
    });
  }

  let action = 'recorded';
  let updatedWorkspace = workspace;

  if (workspace) {
    switch (eventType) {
      case 'checkout.completed': {
        const plan = inferPlanFromEvent(obj, 'launch_pass');
        updatedWorkspace = store.updateWorkspaceEntitlement(workspace.id, {
          plan,
          status: 'active',
          creemCustomerId: refs.customerId,
          creemSubscriptionId: refs.subscriptionId,
          creemProductId: refs.productId,
          customerEmail: refs.customerEmail,
        });
        action = `granted:${plan}`;
        break;
      }

      case 'subscription.active':
      case 'subscription.paid':
      case 'subscription.trialing': {
        const plan = inferPlanFromEvent(obj, 'pro_monthly');
        updatedWorkspace = store.updateWorkspaceEntitlement(workspace.id, {
          plan,
          status: 'active',
          creemCustomerId: refs.customerId,
          creemSubscriptionId: refs.subscriptionId,
          creemProductId: refs.productId,
          customerEmail: refs.customerEmail,
        });
        action = `granted:${plan}`;
        break;
      }

      case 'subscription.past_due': {
        updatedWorkspace = store.updateWorkspaceEntitlement(workspace.id, {
          status: 'past_due',
          creemCustomerId: refs.customerId,
          creemSubscriptionId: refs.subscriptionId,
        });
        action = 'flagged:past_due';
        break;
      }

      case 'subscription.scheduled_cancel': {
        updatedWorkspace = store.updateWorkspaceEntitlement(workspace.id, {
          status: 'scheduled_cancel',
          creemCustomerId: refs.customerId,
          creemSubscriptionId: refs.subscriptionId,
        });
        action = 'flagged:scheduled_cancel';
        break;
      }

      case 'subscription.expired':
      case 'subscription.paused':
      case 'subscription.canceled': {
        updatedWorkspace = store.updateWorkspaceEntitlement(workspace.id, {
          plan: 'free',
          status: 'revoked',
          creemCustomerId: refs.customerId,
          creemSubscriptionId: refs.subscriptionId,
        });
        action = 'revoked:subscription';
        break;
      }

      case 'refund.created': {
        updatedWorkspace = store.updateWorkspaceEntitlement(workspace.id, {
          plan: 'free',
          status: 'refunded',
          creemCustomerId: refs.customerId,
          creemSubscriptionId: refs.subscriptionId,
        });
        action = 'revoked:refund';
        break;
      }

      default:
        action = `observed:${eventType}`;
        break;
    }
  } else {
    action = 'unmatched_workspace';
  }

  store.recordWebhookEvent({
    eventId,
    eventType,
    workspaceId: updatedWorkspace?.id || null,
    payload: {
      id: eventId,
      eventType,
      action,
      customerId: refs.customerId,
      subscriptionId: refs.subscriptionId,
    },
  });

  return {
    received: true,
    duplicate: false,
    eventId,
    eventType,
    workspaceId: updatedWorkspace?.id || null,
    plan: updatedWorkspace?.plan || null,
    status: updatedWorkspace?.status || null,
    action,
  };
}
