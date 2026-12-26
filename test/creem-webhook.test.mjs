import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { Store } from '../src/db.mjs';
import { processCreemWebhook, verifyCreemSignature } from '../src/services/creem.mjs';

const TEST_SECRET = 'whsec_test_rivalpulse_signing_key_12345';

function signPayload(payloadObj, secret = TEST_SECRET) {
  const raw = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const signature = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return { raw, signature };
}

test('verifyCreemSignature validates exact HMAC-SHA256 digest and rejects tampered inputs', () => {
  const payload = { id: 'evt_sig_1', eventType: 'checkout.completed', object: { id: 'ch_1' } };
  const { raw, signature } = signPayload(payload);

  assert.equal(verifyCreemSignature(raw, signature, TEST_SECRET), true);
  assert.equal(verifyCreemSignature(raw, signature.toUpperCase(), TEST_SECRET), true);

  // Tampered body
  const tamperedRaw = Buffer.from(JSON.stringify({ ...payload, tampered: true }), 'utf8');
  assert.equal(verifyCreemSignature(tamperedRaw, signature, TEST_SECRET), false);

  // Wrong signature / wrong length / missing
  assert.equal(verifyCreemSignature(raw, '0'.repeat(64), TEST_SECRET), false);
  assert.equal(verifyCreemSignature(raw, 'short_sig', TEST_SECRET), false);
  assert.equal(verifyCreemSignature(raw, '', TEST_SECRET), false);
  assert.equal(verifyCreemSignature(raw, signature, 'wrong_secret'), false);
});

test('processCreemWebhook enforces signature, evt_id idempotency, and grant/revoke lifecycle', () => {
  const store = new Store(':memory:');
  try {
    const ws = store.ensureWorkspace('ws_test_creem_01');
    assert.equal(ws.plan, 'free');
    assert.equal(ws.isPaid, false);

    // 1. Invalid signature -> 401
    const badEvent = { id: 'evt_bad', eventType: 'checkout.completed', object: {} };
    assert.throws(
      () =>
        processCreemWebhook({
          rawBody: Buffer.from(JSON.stringify(badEvent)),
          signature: 'f'.repeat(64),
          secret: TEST_SECRET,
          store,
        }),
      (err) => err.status === 401
    );

    // 2. checkout.completed (Launch Pass one-time) -> Grants access
    const checkoutEvent = {
      id: 'evt_checkout_001',
      eventType: 'checkout.completed',
      created_at: Date.now(),
      object: {
        id: 'ch_001',
        product: {
          id: 'prod_launch_1',
          external_id: 'rivalpulse-launch-pass',
          name: 'RivalPulse Launch Pass',
          billing_type: 'onetime',
        },
        customer: {
          id: 'cust_1001',
          email: 'buyer@startup.io',
        },
        metadata: {
          workspaceId: ws.id,
          plan: 'launch_pass',
        },
      },
    };
    const signedCheckout = signPayload(checkoutEvent);
    const res1 = processCreemWebhook({
      rawBody: signedCheckout.raw,
      signature: signedCheckout.signature,
      secret: TEST_SECRET,
      store,
    });
    assert.equal(res1.received, true);
    assert.equal(res1.duplicate, false);
    assert.equal(res1.plan, 'launch_pass');

    let current = store.getWorkspace(ws.id);
    assert.equal(current.isPaid, true);
    assert.equal(current.creemCustomerId, 'cust_1001');
    assert.equal(current.customerEmail, 'buyer@startup.io');

    // 3. Duplicate evt_id -> Idempotently ignored!
    const dupRes = processCreemWebhook({
      rawBody: signedCheckout.raw,
      signature: signedCheckout.signature,
      secret: TEST_SECRET,
      store,
    });
    assert.equal(dupRes.received, true);
    assert.equal(dupRes.duplicate, true);
    assert.equal(dupRes.action, 'ignored_duplicate');

    // 4. subscription.active + subscription.paid -> Pro Monthly
    const subActiveEvent = {
      id: 'evt_sub_active_002',
      eventType: 'subscription.active',
      created_at: Date.now(),
      object: {
        id: 'sub_9001',
        object: 'subscription',
        customer: { id: 'cust_1001', email: 'buyer@startup.io' },
        product: { id: 'prod_pro_1', external_id: 'rivalpulse-pro-monthly', billing_type: 'recurring' },
        metadata: { workspaceId: ws.id, plan: 'pro_monthly' },
      },
    };
    const signedSubActive = signPayload(subActiveEvent);
    const resSub = processCreemWebhook({
      rawBody: signedSubActive.raw,
      signature: signedSubActive.signature,
      secret: TEST_SECRET,
      store,
    });
    assert.equal(resSub.plan, 'pro_monthly');
    current = store.getWorkspace(ws.id);
    assert.equal(current.creemSubscriptionId, 'sub_9001');
    assert.equal(current.isPaid, true);

    // 5. subscription.past_due -> Flagged past_due (still matched by subscriptionId even without metadata)
    const pastDueEvent = {
      id: 'evt_past_due_003',
      eventType: 'subscription.past_due',
      created_at: Date.now(),
      object: {
        id: 'sub_9001',
        object: 'subscription',
        customer: 'cust_1001',
      },
    };
    const signedPastDue = signPayload(pastDueEvent);
    processCreemWebhook({
      rawBody: signedPastDue.raw,
      signature: signedPastDue.signature,
      secret: TEST_SECRET,
      store,
    });
    current = store.getWorkspace(ws.id);
    assert.equal(current.status, 'past_due');

    // 6. subscription.paid -> Restores active status
    const subPaidEvent = {
      id: 'evt_sub_paid_004',
      eventType: 'subscription.paid',
      created_at: Date.now(),
      object: {
        id: 'sub_9001',
        object: 'subscription',
        customer: 'cust_1001',
      },
    };
    const signedSubPaid = signPayload(subPaidEvent);
    processCreemWebhook({
      rawBody: signedSubPaid.raw,
      signature: signedSubPaid.signature,
      secret: TEST_SECRET,
      store,
    });
    current = store.getWorkspace(ws.id);
    assert.equal(current.status, 'active');
    assert.equal(current.isPaid, true);

    // 7. subscription.expired -> Revokes access
    const expiredEvent = {
      id: 'evt_sub_exp_005',
      eventType: 'subscription.expired',
      created_at: Date.now(),
      object: {
        id: 'sub_9001',
        object: 'subscription',
        customer: 'cust_1001',
      },
    };
    const signedExpired = signPayload(expiredEvent);
    processCreemWebhook({
      rawBody: signedExpired.raw,
      signature: signedExpired.signature,
      secret: TEST_SECRET,
      store,
    });
    current = store.getWorkspace(ws.id);
    assert.equal(current.plan, 'free');
    assert.equal(current.status, 'revoked');
    assert.equal(current.isPaid, false);

    // 8. Re-grant then test refund.created -> Revokes access
    const regrant = signPayload({
      id: 'evt_regrant_006',
      eventType: 'checkout.completed',
      object: {
        id: 'ch_002',
        customer: { id: 'cust_1001', email: 'buyer@startup.io' },
        product: { external_id: 'rivalpulse-launch-pass', billing_type: 'onetime' },
        metadata: { workspaceId: ws.id, plan: 'launch_pass' },
      },
    });
    processCreemWebhook({
      rawBody: regrant.raw,
      signature: regrant.signature,
      secret: TEST_SECRET,
      store,
    });
    assert.equal(store.getWorkspace(ws.id).isPaid, true);

    const refundEvent = signPayload({
      id: 'evt_refund_007',
      eventType: 'refund.created',
      object: {
        id: 'ref_001',
        customer: 'cust_1001',
      },
    });
    processCreemWebhook({
      rawBody: refundEvent.raw,
      signature: refundEvent.signature,
      secret: TEST_SECRET,
      store,
    });
    current = store.getWorkspace(ws.id);
    assert.equal(current.plan, 'free');
    assert.equal(current.status, 'refunded');
    assert.equal(current.isPaid, false);
  } finally {
    store.close();
  }
});
