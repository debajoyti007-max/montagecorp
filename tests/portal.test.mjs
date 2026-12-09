import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loadEnvLocal } from '../scripts/load-env.mjs';
import {
  BUYER_DEPOSIT_TIERS,
  computeDepositAmounts,
  DEFAULT_BUYER_PERMISSIONS,
  DEFAULT_SELLER_PERMISSIONS,
  DEPOSIT_TIERS,
  mapPermissionsFromDb,
  normalizeProductVariants,
  normalizeRole,
  resolveTierForDeposit,
  sanitizeBuyerPermissions,
  sanitizePermissions,
  sanitizePrefix
} from '../.api-dist/_lib/portalConfig.js';
import {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature
} from '../.api-dist/_lib/razorpay.js';
import {
  enforceRateLimit,
  getClientIpFingerprint,
  guardDuplicateBurst,
  resetRateLimitsForTests,
  resolveRateLimitKey
} from '../.api-dist/_lib/rateLimit.js';
import {
  formatLicenseKey,
  hashToken,
  isInDownline,
  mintLicenseKeys,
  timingSafeEqualStr
} from '../.api-dist/_lib/supabase.js';
import { fetchSupplierBalance, fetchSupplierCatalog } from '../.api-dist/_lib/supplier.js';
import { GET as routerGet, POST as routerPost } from '../.api-dist/router.js';
import { POST as v1GeneratePost } from '../.api-dist/v1/generate_key.js';
import { POST as v1VerifyPost } from '../.api-dist/v1/verify_key.js';
import { GET as stateGet } from '../.api-dist/_routes/portal/state.js';

function restoreEnv(key, prev) {
  if (prev === undefined) delete process.env[key];
  else process.env[key] = prev;
}

function loadEnvLocalIfPresent() {
  if (!loadEnvLocal()) return false;
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

test('deposit tier resolution and USD/INR conversion math', () => {
  const tier1 = resolveTierForDeposit({ id: 'tier-1', payUsd: 1, creditUsd: 999999 });
  assert.ok(tier1);
  assert.equal(tier1.creditUsd, 1);
  assert.deepEqual(computeDepositAmounts(tier1, 90), { payUsd: 1, creditUsd: 1, payableInr: 90 });

  const tier25 = DEPOSIT_TIERS.find((t) => t.id === 'tier-25');
  assert.ok(tier25);
  assert.deepEqual(computeDepositAmounts(tier25, 90), { payUsd: 25, creditUsd: 25, payableInr: 2250 });

  assert.equal(resolveTierForDeposit({ id: 'invalid', payUsd: 999 }), null);
});

test('permissions mapping enforces full owner access and preserves seller toggles', () => {
  const sanitized = sanitizePermissions({ ...DEFAULT_SELLER_PERMISSIONS, deviceReset: true, subResellers: false });
  assert.equal(sanitized.deviceReset, true);
  assert.equal(sanitized.subResellers, false);

  const mappedOwner = mapPermissionsFromDb({ generateKeys: false }, 'owner');
  assert.equal(mappedOwner.generateKeys, true);
  assert.equal(mappedOwner.apiAccess, true);

  assert.equal(normalizeRole('owner'), 'owner');
  assert.equal(normalizeRole('reseller'), 'reseller');
  assert.equal(normalizeRole('admin'), 'reseller');
  assert.equal(normalizeRole('buyer'), 'buyer');
  assert.equal(mapPermissionsFromDb({}, 'admin').generateKeys, true);
  assert.equal(mapPermissionsFromDb({ transactions: true, apiAccess: true }, 'buyer').transactions, false);
});

test('fetchSupplierBalance parses live balance and handles 403 disabled permission gracefully', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevSupUrl = process.env.SUPPLIER_API_URL;
  const prevSupTok = process.env.SUPPLIER_API_TOKEN;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  process.env.SUPPLIER_API_URL = 'https://sellerdashboard.store/api/v1';
  process.env.SUPPLIER_API_TOKEN = 'VSD_mock_balance_tok';

  let mode = 'ok';
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/montage_config')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (u.endsWith('/balance.php')) {
      if (mode === 'ok') {
        return new Response(JSON.stringify({ ok: true, balance: '42.75', currency: 'USD' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          ok: false,
          status: 'error',
          error: { code: 'forbidden', message: 'Balance check permission disabled for this API key' }
        }),
        { status: 403 }
      );
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  try {
    const live = await fetchSupplierBalance(true);
    assert.equal(live.available, true);
    assert.equal(live.balanceUsd, 42.75);
    assert.equal(live.currency, 'USD');

    mode = 'forbidden';
    const blocked = await fetchSupplierBalance(true);
    assert.equal(blocked.available, false);
    assert.match(blocked.error || '', /Balance check permission disabled/i);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
    restoreEnv('SUPPLIER_API_URL', prevSupUrl);
    restoreEnv('SUPPLIER_API_TOKEN', prevSupTok);
  }
});

test('sanitizePrefix blocks reserved owner/master tokens and formats secure keys', () => {
  assert.equal(sanitizePrefix('MASTER99'), 'MONTAGE');
  assert.equal(sanitizePrefix('owner!'), 'MONTAGE');
  assert.equal(sanitizePrefix('mc-pro_01'), 'MCPRO01');

  const key = formatLicenseKey('montage');
  assert.match(key, /^MONTAGE-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}$/);
});

test('normalizeProductVariants preserves supplier metadata consistently', () => {
  const variants = normalizeProductVariants([
    { id: 'dur-5', slot: '1 Day', days: 1, priceUsd: 2.5, supplierPriceUsd: 2, durationId: 5, stock: 14, isCustom: false }
  ]);
  assert.equal(variants.length, 1);
  assert.equal(variants[0].priceUsd, 2.5);
  assert.equal(variants[0].supplierPriceUsd, 2);
  assert.equal(variants[0].durationId, 5);
  assert.equal(variants[0].stock, 14);
  assert.equal(variants[0].label, '1 Day — $2.50');
});

test('token hashing and downline isolation checks', () => {
  const h1 = hashToken('MC_LIVE_abc');
  const h2 = hashToken('MC_LIVE_abc');
  const h3 = hashToken('MC_LIVE_xyz');
  assert.equal(timingSafeEqualStr(h1, h2), true);
  assert.equal(timingSafeEqualStr(h1, h3), false);

  const accounts = [
    { id: '1', username: 'mc_owner', email: '', role: 'owner', balance_usd: 0, uplink: 'system', status: 'ACTIVE', permissions: {} },
    { id: '2', username: 'adminA', email: '', role: 'admin', balance_usd: 0, uplink: 'mc_owner', status: 'ACTIVE', permissions: {} },
    { id: '3', username: 'sellerA1', email: '', role: 'reseller', balance_usd: 0, uplink: 'adminA', status: 'ACTIVE', permissions: {} },
    { id: '4', username: 'sellerB1', email: '', role: 'reseller', balance_usd: 0, uplink: 'mc_owner', status: 'ACTIVE', permissions: {} }
  ];

  assert.equal(isInDownline(accounts, 'adminA', 'sellerA1', false), true);
  assert.equal(isInDownline(accounts, 'adminA', 'sellerB1', false), false);
  assert.equal(isInDownline(accounts, 'adminA', 'mc_owner', false), false);
  assert.equal(isInDownline(accounts, 'mc_owner', 'sellerB1', false), true);
});

test('HTTP handler authentication and validation boundaries', async () => {
  const r1 = await v1GeneratePost(new Request('https://montage.test/api/v1/generate_key', { method: 'POST', body: '{}' }));
  assert.equal(r1.status, 401);

  const rCatalog = await routerGet(new Request('https://montage.test/api/router?route=v1/catalog'));
  assert.equal(rCatalog.status, 401);

  const rVerify = await v1VerifyPost(new Request('https://montage.test/api/v1/verify_key', { method: 'POST', body: '{}' }));
  assert.equal(rVerify.status, 400);

  const rVerifyComma = await v1VerifyPost(
    new Request('https://montage.test/api/v1/verify_key', {
      method: 'POST',
      body: JSON.stringify({ key: 'MONTAGE-TEST', hwid: 'A,B' })
    })
  );
  assert.equal(rVerifyComma.status, 400);

  const rSetup = await routerPost(new Request('https://montage.test/api/router?route=auth/setup-owner', { method: 'POST', body: '{}' }));
  assert.equal(rSetup.status, 403);

  const rUnknown = await routerGet(new Request('https://montage.test/api/router?route=unknown/route'));
  assert.equal(rUnknown.status, 404);

  const r2 = await routerPost(
    new Request('https://montage.test/api/router?route=keys/action', {
      method: 'POST',
      body: JSON.stringify({ action: 'pause', licenseKey: 'MONTAGE-TEST' })
    })
  );
  assert.equal(r2.status, 401);

  const r3 = await routerPost(
    new Request('https://montage.test/api/router?route=admin/action', {
      method: 'POST',
      body: JSON.stringify({ type: 'save_system' })
    })
  );
  assert.equal(r3.status, 403);

  const r4 = await routerPost(
    new Request('https://montage.test/api/router?route=auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'only-user' })
    })
  );
  assert.equal(r4.status, 400);

  const r5 = await routerPost(
    new Request('https://montage.test/api/router?route=buyer/public', {
      method: 'POST',
      body: JSON.stringify({ action: 'verify', licenseKey: '' })
    })
  );
  assert.equal(r5.status, 400);

  const rOrderUnauth = await routerPost(
    new Request('https://montage.test/api/router?route=buyer/public', {
      method: 'POST',
      body: JSON.stringify({ action: 'order', productId: 'sup-1', planSlot: '1 Day' })
    })
  );
  assert.equal(rOrderUnauth.status, 401);
});

test('Buyer role is blocked from reseller/admin actions and can self-register cleanly', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';

  const claimedEmails = new Set();
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url.includes('/rest/v1/montage_idempotency') && init?.method === 'POST') {
      if (claimedEmails.has(body.idem_key)) {
        return new Response(JSON.stringify({ message: 'duplicate key value' }), { status: 409 });
      }
      claimedEmails.add(body.idem_key);
      return new Response('', { status: 201 });
    }
    if (url.includes('/rest/v1/montage_idempotency?idem_key=eq.') && init?.method === 'DELETE') {
      const k = decodeURIComponent(url.split('idem_key=eq.')[1]);
      claimedEmails.delete(k);
      return new Response(null, { status: 204 });
    }
    if (url.includes('/rest/v1/rpc/rpc_montage_register_buyer')) {
      return new Response(
        JSON.stringify({
          success: true,
          session_token: 'mc_sess_buyer123',
          user: { id: 'b-1', username: 'newbuyer', email: 'b@example.com', role: 'buyer' }
        }),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_sessions')) {
      return new Response(
        JSON.stringify([{ account_id: 'b-1', expires_at: new Date(Date.now() + 3600000).toISOString() }]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_accounts')) {
      return new Response(
        JSON.stringify([
          {
            id: 'b-1',
            username: 'newbuyer',
            email: 'b@example.com',
            role: 'buyer',
            balance_usd: 0,
            uplink: 'self_signup',
            status: 'ACTIVE',
            permissions: {}
          }
        ]),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const regRes = await routerPost(
      new Request('https://montage.test/api/router?route=auth/register', {
        method: 'POST',
        body: JSON.stringify({ username: 'newbuyer', email: 'b@example.com', password: 'password123' })
      })
    );
    assert.equal(regRes.status, 200);
    const regJson = await regRes.json();
    assert.equal(regJson.sessionToken, 'mc_sess_buyer123');

    const dupEmailRes = await routerPost(
      new Request('https://montage.test/api/router?route=auth/register', {
        method: 'POST',
        body: JSON.stringify({ username: 'anotheruser', email: 'B@example.com', password: 'password123' })
      })
    );
    assert.equal(dupEmailRes.status, 409);

    for (const route of ['keys/generate', 'deposits', 'accounts/manage']) {
      const r = await routerPost(
        new Request(`https://montage.test/api/router?route=${route}`, {
          method: 'POST',
          headers: { Authorization: 'Bearer mc_sess_buyer123' },
          body: JSON.stringify({ type: 'create', tier: { id: 'tier-1', payUsd: 1 }, method: 'UPI', utr: '123456' })
        })
      );
      assert.equal(r.status, 403, `Expected 403 for buyer calling ${route}`);
    }
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
  }
});

test('Razorpay webhook and checkout signature verify HMAC-SHA256 and fulfill orders atomically', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevRzpEn = process.env.RAZORPAY_ENABLED;
  const prevRzpId = process.env.RAZORPAY_KEY_ID;
  const prevRzpSec = process.env.RAZORPAY_KEY_SECRET;
  const prevRzpWh = process.env.RAZORPAY_WEBHOOK_SECRET;
  const prevSupUrl = process.env.SUPPLIER_API_URL;
  const prevSupTok = process.env.SUPPLIER_API_TOKEN;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  process.env.RAZORPAY_ENABLED = 'true';
  process.env.RAZORPAY_KEY_ID = 'rzp_test_MockKey123';
  process.env.RAZORPAY_KEY_SECRET = 'sec_test_MockSecret123';
  process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_montage_123';
  process.env.SUPPLIER_API_URL = 'https://mock-supplier.example/api/v1';
  process.env.SUPPLIER_API_TOKEN = 'mock-sup-tok';

  const checkoutSig = crypto
    .createHmac('sha256', 'sec_test_MockSecret123')
    .update('order_Sig1|pay_Sig1')
    .digest('hex');
  assert.equal(
    verifyRazorpayCheckoutSignature({
      orderId: 'order_Sig1',
      paymentId: 'pay_Sig1',
      signature: checkoutSig,
      keySecret: 'sec_test_MockSecret123'
    }),
    true
  );
  assert.equal(
    verifyRazorpayCheckoutSignature({
      orderId: 'order_Sig1',
      paymentId: 'pay_Sig1',
      signature: 'bad_sig',
      keySecret: 'sec_test_MockSecret123'
    }),
    false
  );

  let reviewCalledWithKey = '';
  let supplierMintCount = 0;
  let reviewAttemptCount = 0;
  let orderCompleted = false;
  const processedDeliveries = new Set();
  const idemStore = new Map();
  idemStore.set('rzp_order:order_RzpWh1', {
    idem_key: 'rzp_order:order_RzpWh1',
    response_json: {
      kind: 'buyer_order',
      internalId: 'MC_ORD_RZP1',
      amountPaise: 9000,
      username: 'buyer_rzp'
    },
    created_at: new Date().toISOString()
  });

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;

    if (url.includes('/rest/v1/montage_config')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_idempotency?idem_key=eq.') && method === 'GET') {
      const keyParam = decodeURIComponent(url.split('idem_key=eq.')[1].split('&')[0]);
      if (processedDeliveries.has(keyParam)) {
        return new Response(JSON.stringify([{ idem_key: keyParam }]), { status: 200 });
      }
      if (idemStore.has(keyParam)) {
        return new Response(JSON.stringify([idemStore.get(keyParam)]), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_idempotency?idem_key=eq.') && method === 'PATCH') {
      const keyParam = decodeURIComponent(url.split('idem_key=eq.')[1]);
      idemStore.set(keyParam, { idem_key: keyParam, response_json: body.response_json, created_at: new Date().toISOString() });
      return new Response(null, { status: 204 });
    }
    if (url.includes('/rest/v1/montage_idempotency?idem_key=eq.') && method === 'DELETE') {
      const keyParam = decodeURIComponent(url.split('idem_key=eq.')[1]);
      idemStore.delete(keyParam);
      return new Response(null, { status: 204 });
    }
    if (url.includes('/rest/v1/montage_idempotency')) {
      if (url.includes('on_conflict')) {
        processedDeliveries.add(body.idem_key);
        return new Response('', { status: 201 });
      }
      if (idemStore.has(body.idem_key)) {
        return new Response(JSON.stringify({ message: 'duplicate key value' }), { status: 409 });
      }
      idemStore.set(body.idem_key, { idem_key: body.idem_key, response_json: body.response_json, created_at: body.created_at });
      return new Response('', { status: 201 });
    }
    if (url.includes('/rest/v1/montage_buyer_orders?payment_ref=eq.') || url.includes('/rest/v1/montage_deposits?utr=eq.')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_buyer_orders?id=eq.MC_ORD_RZP1&select=')) {
      return new Response(
        JSON.stringify([
          {
            id: 'MC_ORD_RZP1',
            buyer_username: 'buyer_rzp',
            buyer_email: 'buyer@example.com',
            product_id: 'sup-100001-alpha',
            product_name: 'Alpha Regedit iOS',
            plan_slot: 'WRONG_REASSIGNED_SLOT',
            duration_id: 65,
            supplier_cost_usd: 0.3,
            amount_usd: 1,
            amount_inr: 90,
            method: 'Razorpay',
            payment_ref: orderCompleted ? 'pay_Rzp1' : 'order_RzpWh1',
            status: orderCompleted ? 'COMPLETED' : 'PENDING',
            license_key: orderCompleted ? reviewCalledWithKey : 'PENDING_REVIEW',
            created_at: '2026-12-09T00:00:00Z'
          }
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_buyer_orders?id=eq.MC_ORD_RZP1')) {
      return new Response(null, { status: 204 });
    }
    if (url.includes('/rest/v1/montage_products')) {
      return new Response(
        JSON.stringify([
          {
            id: 'sup-100001-alpha',
            name: 'Alpha Regedit iOS',
            platform: 'iOS',
            version: '1.0.0',
            download_url: '',
            status: 'ACTIVE',
            supplier_product_id: 100001,
            source: 'supplier',
            variants: [
              { id: 'dur-66', slot: 'WRONG_REASSIGNED_SLOT', days: 3, priceUsd: 2, supplierPriceUsd: 0.6, durationId: 66, stock: 5 },
              { id: 'dur-65', slot: '1 Day', days: 1, priceUsd: 1, supplierPriceUsd: 0.3, durationId: 65, stock: 5 }
            ]
          }
        ]),
        { status: 200 }
      );
    }
    if (url.endsWith('/generate_key.php')) {
      supplierMintCount += 1;
      assert.equal(body.duration_id, 65);
      return new Response(JSON.stringify({ ok: true, keys: ['RZP-FULFILLED-KEY-88'] }), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_accounts?role=eq.owner')) {
      return new Response(JSON.stringify([{ username: 'mc_owner' }]), { status: 200 });
    }
    if (url.includes('/rest/v1/rpc/rpc_montage_review_buyer_order')) {
      reviewAttemptCount += 1;
      if (reviewAttemptCount === 1) {
        return new Response(JSON.stringify({ success: false, error: 'Transient DB timeout' }), { status: 200 });
      }
      reviewCalledWithKey = body.p_license_key;
      orderCompleted = true;
      return new Response(JSON.stringify({ success: true, status: 'COMPLETED' }), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_activities')) {
      return new Response('', { status: 201 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const webhookBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_Rzp1',
            order_id: 'order_RzpWh1',
            amount: 9000,
            currency: 'INR',
            status: 'captured'
          }
        }
      }
    });

    assert.equal(verifyRazorpayWebhookSignature(webhookBody, '0'.repeat(64), 'whsec_test_montage_123'), false);

    const badSigRes = await routerPost(
      new Request('https://montage.test/api/router?route=payments/razorpay-webhook', {
        method: 'POST',
        headers: { 'x-razorpay-signature': '0'.repeat(64) },
        body: webhookBody
      })
    );
    assert.equal(badSigRes.status, 401);

    const validSig = crypto.createHmac('sha256', 'whsec_test_montage_123').update(webhookBody).digest('hex');
    assert.equal(verifyRazorpayWebhookSignature(webhookBody, validSig, 'whsec_test_montage_123'), true);

    const recRes1 = await routerPost(
      new Request('https://montage.test/api/router?route=payments/razorpay-webhook', {
        method: 'POST',
        headers: { 'x-razorpay-signature': validSig, 'x-razorpay-event-id': 'evt_rzp_1' },
        body: webhookBody
      })
    );
    assert.equal(recRes1.status, 200);
    const recBody1 = await recRes1.json();
    assert.equal(recBody1.fulfilled, false);
    assert.equal(supplierMintCount, 1);

    // Retry same delivery after failed DB commit: fulfills via cached key WITHOUT minting a second key
    const recRes2 = await routerPost(
      new Request('https://montage.test/api/router?route=payments/razorpay-webhook', {
        method: 'POST',
        headers: { 'x-razorpay-signature': validSig, 'x-razorpay-event-id': 'evt_rzp_1' },
        body: webhookBody
      })
    );
    assert.equal(recRes2.status, 200);
    const recBody2 = await recRes2.json();
    assert.equal(recBody2.fulfilled, true);
    assert.equal(reviewCalledWithKey, 'RZP-FULFILLED-KEY-88');
    assert.equal(supplierMintCount, 1);

    const dupRes = await routerPost(
      new Request('https://montage.test/api/router?route=payments/razorpay-webhook', {
        method: 'POST',
        headers: { 'x-razorpay-signature': validSig, 'x-razorpay-event-id': 'evt_rzp_1' },
        body: webhookBody
      })
    );
    assert.equal(dupRes.status, 200);
    const dupBody = await dupRes.json();
    assert.equal(dupBody.deduplicated, true);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
    restoreEnv('RAZORPAY_ENABLED', prevRzpEn);
    restoreEnv('RAZORPAY_KEY_ID', prevRzpId);
    restoreEnv('RAZORPAY_KEY_SECRET', prevRzpSec);
    restoreEnv('RAZORPAY_WEBHOOK_SECRET', prevRzpWh);
    restoreEnv('SUPPLIER_API_URL', prevSupUrl);
    restoreEnv('SUPPLIER_API_TOKEN', prevSupTok);
  }
});

test('Two-Phase Saga mintLicenseKeys succeeds via mocked upstream supplier and finalizes profit', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevSupUrl = process.env.SUPPLIER_API_URL;
  const prevSupTok = process.env.SUPPLIER_API_TOKEN;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  process.env.SUPPLIER_API_URL = 'https://mock-supplier.example/api/v1';
  process.env.SUPPLIER_API_TOKEN = 'mock-supplier-token';

  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });

    if (url.includes('/rest/v1/montage_products')) {
      return new Response(
        JSON.stringify([
          {
            id: 'sup-100001-alpha',
            name: 'Alpha Regedit iOS',
            platform: 'iOS',
            version: '1.0.0',
            download_url: '',
            status: 'ACTIVE',
            supplier_product_id: 100001,
            source: 'supplier',
            variants: [
              { id: 'dur-65', slot: '1 Day', days: 1, priceUsd: 1.0, supplierPriceUsd: 0.3, durationId: 65, stock: 50, isCustom: false }
            ]
          }
        ]),
        { status: 200 }
      );
    }

    if (url.includes('/rest/v1/montage_config')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }

    if (url.includes('/rest/v1/rpc/rpc_montage_reserve_mint')) {
      return new Response(
        JSON.stringify({
          success: true,
          idempotent: false,
          reserved: true,
          orderRef: 'ORD-MOCK-001',
          totalCostUsd: 0.9,
          supplierCostUsd: 0.3,
          remainingBalanceUsd: 9.1
        }),
        { status: 200 }
      );
    }

    if (url.endsWith('/generate_key.php')) {
      assert.equal(body.duration_id, 65);
      assert.equal(body.quantity, 1);
      return new Response(JSON.stringify({ ok: true, keys: ['SUP-ALPHA-REAL-0001'] }), { status: 200 });
    }

    if (url.includes('/rest/v1/rpc/rpc_montage_finalize_mint')) {
      assert.deepEqual(body.p_keys, ['SUP-ALPHA-REAL-0001']);
      assert.equal(body.p_supplier_cost_usd, 0.3);
      assert.equal(body.p_client_price_usd, 0.9);
      return new Response(
        JSON.stringify({
          success: true,
          keys: ['SUP-ALPHA-REAL-0001'],
          totalCostUsd: 0.9,
          supplierCostUsd: 0.3,
          profitUsd: 0.6,
          remainingBalanceUsd: 9.1,
          product: 'Alpha Regedit iOS',
          plan: '1 Day'
        }),
        { status: 200 }
      );
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const result = await mintLicenseKeys({
      actor: {
        id: 'acc-1',
        username: 'reseller_pro',
        email: 'r@example.com',
        role: 'reseller',
        balanceUsd: 10,
        uplink: 'owner',
        status: 'ACTIVE',
        permissions: { ...DEFAULT_SELLER_PERMISSIONS },
        discountPercent: 10,
        allowedProducts: [],
        sessionToken: 'sess'
      },
      durationId: 65,
      quantity: 1,
      idempotencyKey: 'order-abc'
    });

    assert.deepEqual(result.keys, ['SUP-ALPHA-REAL-0001']);
    assert.equal(result.totalCostUsd, 0.9);
    assert.equal(result.supplierCostUsd, 0.3);
    assert.equal(result.profitUsd, 0.6);
    assert.equal(result.remainingBalanceUsd, 9.1);
    assert.ok(calls.some((c) => c.url.endsWith('/generate_key.php')));
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
    restoreEnv('SUPPLIER_API_URL', prevSupUrl);
    restoreEnv('SUPPLIER_API_TOKEN', prevSupTok);
  }
});

test('Two-Phase Saga automatically refunds balance when upstream generate_key fails', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevSupUrl = process.env.SUPPLIER_API_URL;
  const prevSupTok = process.env.SUPPLIER_API_TOKEN;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  process.env.SUPPLIER_API_URL = 'https://mock-supplier.example/api/v1';
  process.env.SUPPLIER_API_TOKEN = 'mock-supplier-token';

  let refundPayload = null;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;

    if (url.includes('/rest/v1/montage_products')) {
      return new Response(
        JSON.stringify([
          {
            id: 'sup-100001-alpha',
            name: 'Alpha Regedit iOS',
            platform: 'iOS',
            version: '1.0.0',
            download_url: '',
            status: 'ACTIVE',
            supplier_product_id: 100001,
            source: 'supplier',
            variants: [
              { id: 'dur-65', slot: '1 Day', days: 1, priceUsd: 2.0, supplierPriceUsd: 1.5, durationId: 65, stock: 5, isCustom: false }
            ]
          }
        ]),
        { status: 200 }
      );
    }

    if (url.includes('/rest/v1/montage_config')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }

    if (url.includes('/rest/v1/rpc/rpc_montage_reserve_mint')) {
      return new Response(
        JSON.stringify({
          success: true,
          reserved: true,
          orderRef: 'ORD-REFUND-99',
          totalCostUsd: 2.0,
          supplierCostUsd: 1.5,
          remainingBalanceUsd: 3.0
        }),
        { status: 200 }
      );
    }

    if (url.endsWith('/generate_key.php')) {
      return new Response(JSON.stringify({ ok: false, error: 'Upstream supplier balance exhausted' }), { status: 400 });
    }

    if (url.includes('/rest/v1/rpc/rpc_montage_refund_mint')) {
      refundPayload = body;
      return new Response(JSON.stringify({ success: true, refundedUsd: 2.0, balanceUsd: 5.0 }), { status: 200 });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    await assert.rejects(
      () =>
        mintLicenseKeys({
          actor: {
            id: 'acc-1',
            username: 'reseller_pro',
            email: 'r@example.com',
            role: 'reseller',
            balanceUsd: 5,
            uplink: 'owner',
            status: 'ACTIVE',
            permissions: { ...DEFAULT_SELLER_PERMISSIONS },
            discountPercent: 0,
            allowedProducts: [],
            sessionToken: 'sess'
          },
          durationId: 65,
          quantity: 1
        }),
      /Upstream supplier balance exhausted/
    );

    assert.ok(refundPayload);
    assert.equal(refundPayload.p_order_ref, 'ORD-REFUND-99');
    assert.equal(refundPayload.p_refund_usd, 2.0);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
    restoreEnv('SUPPLIER_API_URL', prevSupUrl);
    restoreEnv('SUPPLIER_API_TOKEN', prevSupTok);
  }
});

test('Reseller sub-seller creation clamps escalated permissions, discount, and product allowlist', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';

  let createRpcBody = null;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;

    if (url.includes('/rest/v1/montage_sessions')) {
      return new Response(
        JSON.stringify([{ account_id: 'res-uuid-1', expires_at: new Date(Date.now() + 3600000).toISOString() }]),
        { status: 200 }
      );
    }

    if (url.includes('/rest/v1/montage_accounts')) {
      return new Response(
        JSON.stringify([
          {
            id: 'res-uuid-1',
            username: 'parent_reseller',
            email: 'p@example.com',
            role: 'reseller',
            balance_usd: 50,
            uplink: 'mc_owner',
            status: 'ACTIVE',
            discount_percent: 10,
            allowed_products: ['sup-100001-alpha'],
            permissions: {
              ...DEFAULT_SELLER_PERMISSIONS,
              subResellers: true,
              deviceReset: false,
              apiAccess: false
            }
          }
        ]),
        { status: 200 }
      );
    }

    if (url.includes('/rest/v1/rpc/rpc_montage_create_account')) {
      createRpcBody = body;
      return new Response(JSON.stringify({ success: true, username: body.p_username }), { status: 200 });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const adminAttempt = await routerPost(
      new Request('https://montage.test/api/router?route=accounts/manage', {
        method: 'POST',
        headers: { Authorization: 'Bearer mc_sess_test' },
        body: JSON.stringify({
          type: 'create',
          username: 'rogue_admin',
          password: 'password123',
          role: 'admin'
        })
      })
    );
    assert.equal(adminAttempt.status, 403);

    const invalidRoleAttempt = await routerPost(
      new Request('https://montage.test/api/router?route=accounts/manage', {
        method: 'POST',
        headers: { Authorization: 'Bearer mc_sess_test' },
        body: JSON.stringify({
          type: 'create',
          username: 'typo_role_user',
          password: 'password123',
          role: 'staff_typo'
        })
      })
    );
    assert.equal(invalidRoleAttempt.status, 400);

    const subAttempt = await routerPost(
      new Request('https://montage.test/api/router?route=accounts/manage', {
        method: 'POST',
        headers: { Authorization: 'Bearer mc_sess_test' },
        body: JSON.stringify({
          type: 'create',
          username: 'sub_seller_1',
          email: 'sub@example.com',
          password: 'password123',
          role: 'reseller',
          discountPercent: 75,
          allowedProducts: ['sup-999-disallowed'],
          permissions: {
            ...DEFAULT_SELLER_PERMISSIONS,
            deviceReset: true,
            apiAccess: true
          }
        })
      })
    );
    assert.equal(subAttempt.status, 200);
    assert.ok(createRpcBody);
    assert.equal(createRpcBody.p_permissions.deviceReset, false);
    assert.equal(createRpcBody.p_permissions.apiAccess, false);
    assert.equal(createRpcBody.p_discount_percent, 10);
    assert.deepEqual(createRpcBody.p_allowed_products, ['sup-100001-alpha']);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
  }
});

test('Owner buyer account creation rolls back created row if follow-up role PATCH fails', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';

  let deletedFilter = '';
  let failPatch = true;
  let lastPatchBody = null;
  let lastRpcBody = null;

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;

    if (url.includes('/rest/v1/montage_sessions')) {
      return new Response(
        JSON.stringify([{ account_id: 'owner-uuid-1', expires_at: new Date(Date.now() + 3600000).toISOString() }]),
        { status: 200 }
      );
    }

    if (url.includes('/rest/v1/montage_accounts') && method === 'GET') {
      return new Response(
        JSON.stringify([
          {
            id: 'owner-uuid-1',
            username: 'mc_owner',
            email: 'owner@example.com',
            role: 'owner',
            balance_usd: 0,
            uplink: 'system',
            status: 'ACTIVE',
            permissions: {}
          }
        ]),
        { status: 200 }
      );
    }

    if (url.includes('/rest/v1/rpc/rpc_montage_create_account')) {
      lastRpcBody = body;
      return new Response(JSON.stringify({ success: true, id: 'new-buyer-uuid', username: body.p_username }), {
        status: 200
      });
    }

    if (url.includes('/rest/v1/montage_accounts?id=eq.new-buyer-uuid') && method === 'PATCH') {
      lastPatchBody = body;
      if (failPatch) {
        return new Response(JSON.stringify({ message: 'Simulated PATCH failure' }), { status: 500 });
      }
      return new Response(null, { status: 204 });
    }

    if (url.includes('/rest/v1/montage_accounts?id=eq.new-buyer-uuid') && method === 'DELETE') {
      deletedFilter = url;
      return new Response(null, { status: 204 });
    }

    throw new Error(`Unexpected fetch ${method} ${url}`);
  };

  try {
    const failedRes = await routerPost(
      new Request('https://montage.test/api/router?route=accounts/manage', {
        method: 'POST',
        headers: { Authorization: 'Bearer mc_sess_owner' },
        body: JSON.stringify({
          type: 'create',
          username: 'new_buyer_1',
          email: 'buyer1@example.com',
          password: 'password123',
          role: 'buyer',
          discountPercent: 50,
          allowedProducts: ['prod-1']
        })
      })
    );
    assert.equal(failedRes.status, 500);
    assert.ok(deletedFilter.includes('id=eq.new-buyer-uuid'));
    assert.equal(lastRpcBody.p_discount_percent, 0);
    assert.deepEqual(lastRpcBody.p_allowed_products, []);

    failPatch = false;
    const okRes = await routerPost(
      new Request('https://montage.test/api/router?route=accounts/manage', {
        method: 'POST',
        headers: { Authorization: 'Bearer mc_sess_owner' },
        body: JSON.stringify({
          type: 'create',
          username: 'new_buyer_2',
          email: 'buyer2@example.com',
          password: 'password123',
          role: 'buyer'
        })
      })
    );
    assert.equal(okRes.status, 200);
    assert.equal(lastPatchBody.role, 'buyer');
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
  }
});

test('Buyer track_order enforces matching email and returns fulfilled key', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify([
        {
          id: 'MC_ORD_ABC12',
          buyer_email: 'buyer@example.com',
          product_name: 'Alpha Regedit iOS',
          plan_slot: '1 Day',
          amount_usd: 1.0,
          amount_inr: 90,
          method: 'UPI',
          status: 'COMPLETED',
          license_key: 'SUP-REAL-BUYER-KEY',
          created_at: new Date().toISOString()
        }
      ]),
      { status: 200 }
    );

  try {
    const wrongEmailRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        body: JSON.stringify({ action: 'track_order', orderId: 'MC_ORD_ABC12', buyerEmail: 'stranger@example.com' })
      })
    );
    assert.equal(wrongEmailRes.status, 404);

    const okRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        body: JSON.stringify({ action: 'track_order', orderId: 'mc_ord_abc12', buyerEmail: 'BUYER@example.com' })
      })
    );
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.order.key, 'SUP-REAL-BUYER-KEY');
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
  }
});

test('GET /api/portal/state exposes synced supplier catalog publicly without wholesale cost or dummy products', async (t) => {
  if (!loadEnvLocalIfPresent()) {
    t.skip('.env.local not present');
    return;
  }
  const res = await stateGet(new Request('https://montage.test/api/portal/state'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.user, null);
  assert.equal(body.roleView, 'buyer');
  assert.ok(Array.isArray(body.products));
  assert.ok(body.products.length > 0);
  assert.equal(body.products.some((p) => p.name === 'Montage Studio iOS' || p.name === 'Montage Studio Android' || p.name === 'Montage Core Desktop'), false);
  assert.equal(body.products.some((p) => p.name.includes('Free Fire')), false);
  for (const p of body.products) {
    assert.equal(p.supplierProductId, undefined);
    for (const v of p.variants) {
      assert.equal(v.supplierPriceUsd, undefined);
    }
  }
  assert.deepEqual(body.buyerOrders, []);
  assert.equal(body.razorpay?.enabled, true);
  assert.ok(typeof body.razorpay?.keyId === 'string' && body.razorpay.keyId.startsWith('rzp_'));
  assert.equal(body.razorpay?.maskedKeySecret, '');
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes('sb_secret_'), false);
  assert.equal(serialized.includes('VSD_'), false);
  assert.equal(serialized.includes('RuUJx'), false);
  assert.equal(serialized.includes('rymon_'), false);
});

test('Read-only fetchSupplierCatalog returns valid live catalog entries without spending balance', async (t) => {
  if (!loadEnvLocalIfPresent() || !process.env.SUPPLIER_API_TOKEN) {
    t.skip('SUPPLIER_API_TOKEN not configured');
    return;
  }
  const items = await fetchSupplierCatalog();
  assert.ok(Array.isArray(items) && items.length > 0);
  assert.ok(typeof items[0].duration_id === 'number');
  assert.ok(typeof items[0].product_id === 'number');
  assert.ok(typeof items[0].name === 'string' && items[0].name.length > 0);
  assert.ok(typeof items[0].price === 'number');
});

test('public anon key cannot invoke rpc_montage_create_account or read montage_accounts', async (t) => {
  if (!loadEnvLocalIfPresent() || !process.env.VITE_SUPABASE_ANON_KEY) {
    t.skip('VITE_SUPABASE_ANON_KEY not present');
    return;
  }
  const url = process.env.SUPABASE_URL.replace(/\/+$/, '');
  const anon = process.env.VITE_SUPABASE_ANON_KEY;

  const rpcRes = await fetch(`${url}/rest/v1/rpc/rpc_montage_create_account`, {
    method: 'POST',
    headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_actor_username: '', p_username: 'intruder', p_password: 'password123' })
  });
  assert.ok(rpcRes.status >= 400);

  const accRes = await fetch(`${url}/rest/v1/montage_accounts?select=username`, {
    headers: { apikey: anon, Authorization: `Bearer ${anon}` }
  });
  const accBody = await accRes.json();
  assert.ok(accRes.status >= 400 || (Array.isArray(accBody) && accBody.length === 0));
});

test('Razorpay checkout signature verification blocks tampering, cross-table replay, and upstream 500s', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevRzpEn = process.env.RAZORPAY_ENABLED;
  const prevRzpId = process.env.RAZORPAY_KEY_ID;
  const prevRzpSec = process.env.RAZORPAY_KEY_SECRET;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  process.env.RAZORPAY_ENABLED = 'true';
  process.env.RAZORPAY_KEY_ID = 'rzp_test_MockKey123';
  process.env.RAZORPAY_KEY_SECRET = 'sec_test_MockSecret123';

  let simulateRzpApiError = false;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/montage_sessions')) {
      return new Response(
        JSON.stringify([{ account_id: 'buyer-1', expires_at: new Date(Date.now() + 3600000).toISOString() }]),
        { status: 200 }
      );
    }
    if (u.includes('/rest/v1/montage_accounts')) {
      return new Response(
        JSON.stringify([
          {
            id: 'buyer-1',
            username: 'buyer_one',
            email: 'buyer@example.com',
            role: 'buyer',
            balance_usd: 0,
            uplink: 'system',
            permissions: {},
            status: 'ACTIVE'
          }
        ]),
        { status: 200 }
      );
    }
    if (u.includes('montage_products')) {
      return new Response(
        JSON.stringify([
          {
            id: 'prod-1',
            name: 'Alpha Regedit iOS',
            platform: 'iOS',
            version: '1.0',
            download_url: '',
            status: 'ACTIVE',
            variants: [{ id: 'd-1', slot: '1 Day', days: 1, priceUsd: 2, supplierPriceUsd: 0.5, durationId: 5, stock: 10 }]
          }
        ]),
        { status: 200 }
      );
    }
    if (u.includes('montage_config')) {
      return new Response(JSON.stringify([{ key: 'system_settings', value: { usdtToInrRate: 90 } }]), { status: 200 });
    }
    if (u.includes('/rest/v1/montage_idempotency')) {
      return new Response(
        JSON.stringify([
          {
            idem_key: 'rzp_order:order_Replay1',
            response_json: {
              kind: 'buyer_order',
              internalId: 'MC_ORD_REPLAY1',
              amountPaise: 18000,
              username: 'buyer_one'
            }
          }
        ]),
        { status: 200 }
      );
    }
    if (u === 'https://api.razorpay.com/v1/orders' && simulateRzpApiError) {
      return new Response(JSON.stringify({ error: { description: 'Gateway error' } }), { status: 500 });
    }
    if (u === 'https://api.razorpay.com/v1/payments/pay_Claimed99') {
      return new Response(
        JSON.stringify({ id: 'pay_Claimed99', order_id: 'order_Replay1', amount: 18000, currency: 'INR', status: 'captured' }),
        { status: 200 }
      );
    }
    if (u.includes('montage_buyer_orders')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (u.includes('montage_deposits')) {
      return new Response(JSON.stringify([{ payment_id: 'MC_DEP_EXISTING' }]), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  try {
    // 1. Missing fields on verify -> 400
    const missingRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-session-token' },
        body: JSON.stringify({ action: 'verify_razorpay', razorpay_order_id: 'order_Replay1' })
      })
    );
    assert.equal(missingRes.status, 400);

    // 2. Signature mismatch -> 400
    const badSigRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-session-token' },
        body: JSON.stringify({
          action: 'verify_razorpay',
          razorpay_order_id: 'order_Replay1',
          razorpay_payment_id: 'pay_Claimed99',
          razorpay_signature: '0'.repeat(64)
        })
      })
    );
    assert.equal(badSigRes.status, 400);

    // 3. Valid signature replaying a pay_Claimed99 already claimed by a deposit -> 409
    const validSig = crypto
      .createHmac('sha256', 'sec_test_MockSecret123')
      .update('order_Replay1|pay_Claimed99')
      .digest('hex');
    const replayRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-session-token' },
        body: JSON.stringify({
          action: 'verify_razorpay',
          razorpay_order_id: 'order_Replay1',
          razorpay_payment_id: 'pay_Claimed99',
          razorpay_signature: validSig
        })
      })
    );
    assert.equal(replayRes.status, 409);

    // 4. Razorpay API failure during order creation -> 500
    simulateRzpApiError = true;
    const apiErrRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-session-token' },
        body: JSON.stringify({
          action: 'order',
          productId: 'prod-1',
          planSlot: '1 Day',
          buyerEmail: 'buyer@example.com',
          method: 'RAZORPAY'
        })
      })
    );
    assert.equal(apiErrRes.status, 500);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
    restoreEnv('RAZORPAY_ENABLED', prevRzpEn);
    restoreEnv('RAZORPAY_KEY_ID', prevRzpId);
    restoreEnv('RAZORPAY_KEY_SECRET', prevRzpSec);
  }
});

test('GET /api/portal/public returns edge-cacheable public showcase payload with zero secrets', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevRzpEn = process.env.RAZORPAY_ENABLED;
  const prevRzpId = process.env.RAZORPAY_KEY_ID;
  const prevRzpSec = process.env.RAZORPAY_KEY_SECRET;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  process.env.RAZORPAY_ENABLED = 'true';
  process.env.RAZORPAY_KEY_ID = 'rzp_test_PublicKey123';
  process.env.RAZORPAY_KEY_SECRET = 'sec_test_HiddenSecret123';

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/montage_products')) {
      return new Response(
        JSON.stringify([
          {
            id: 'prod-pub-1',
            name: 'Alpha Regedit iOS',
            platform: 'iOS',
            version: '1.0',
            download_url: '',
            status: 'ACTIVE',
            supplier_product_id: 101,
            variants: [{ id: 'd-1', slot: '1 Day', days: 1, priceUsd: 0.3, supplierPriceUsd: 0.15, durationId: 5, stock: 10 }]
          }
        ]),
        { status: 200 }
      );
    }
    if (u.includes('/rest/v1/montage_config')) {
      return new Response(
        JSON.stringify([
          { key: 'system_settings', value: { usdtToInrRate: 90 } }
        ]),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  try {
    const res = await routerGet(
      new Request('https://montage.test/api/router?route=portal/public', {
        headers: { Authorization: 'Bearer should-be-ignored-for-public-cache' }
      })
    );
    assert.equal(res.status, 200);
    const cacheHeader = res.headers.get('cache-control') || '';
    assert.match(cacheHeader, /public/);
    assert.match(cacheHeader, /s-maxage=45/);
    const body = await res.json();
    assert.equal(body.user, null);
    assert.equal(body.products.length, 1);
    assert.equal(body.products[0].supplierProductId, undefined);
    assert.equal(body.products[0].variants[0].supplierPriceUsd, undefined);
    assert.equal(body.razorpay.enabled, true);
    assert.equal(body.razorpay.keyId, 'rzp_test_PublicKey123');
    assert.equal(body.razorpay.maskedKeySecret, '');
    assert.equal(body.razorpay.keySecret, undefined);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
    restoreEnv('RAZORPAY_ENABLED', prevRzpEn);
    restoreEnv('RAZORPAY_KEY_ID', prevRzpId);
    restoreEnv('RAZORPAY_KEY_SECRET', prevRzpSec);
  }
});

test('Buyer permissions mapping isolates reseller-only flags and resolves 1:1 BUYER_DEPOSIT_TIERS', () => {
  assert.equal(DEFAULT_BUYER_PERMISSIONS.addBalance, true);
  assert.equal(DEFAULT_BUYER_PERMISSIONS.generateKeys, true);
  assert.equal(DEFAULT_BUYER_PERMISSIONS.apiAccess, false);
  assert.equal(DEFAULT_BUYER_PERMISSIONS.subResellers, false);

  const clamped = sanitizeBuyerPermissions({
    ...DEFAULT_BUYER_PERMISSIONS,
    addBalance: false,
    apiAccess: true,
    subResellers: true,
    telegramBot: true,
    resetKeys: true,
    transactions: true
  });
  assert.equal(clamped._configured, true);
  assert.equal(clamped.addBalance, false);
  assert.equal(clamped.apiAccess, false);
  assert.equal(clamped.subResellers, false);
  assert.equal(clamped.telegramBot, false);
  assert.equal(clamped.resetKeys, false);
  assert.equal(clamped.transactions, false);

  const legacyBuyer = mapPermissionsFromDb({}, 'buyer');
  assert.equal(legacyBuyer.addBalance, true);
  assert.equal(legacyBuyer.generateKeys, true);
  assert.equal(legacyBuyer.apiAccess, false);

  const configuredBuyer = mapPermissionsFromDb(
    { _configured: true, addBalance: false, deposits: false, generateKeys: false, deviceReset: true, apiAccess: true },
    'buyer'
  );
  assert.equal(configuredBuyer.addBalance, false);
  assert.equal(configuredBuyer.generateKeys, false);
  assert.equal(configuredBuyer.deviceReset, true);
  assert.equal(configuredBuyer.apiAccess, false);

  // Buyers cannot resolve reseller tiers, only BUYER_DEPOSIT_TIERS
  assert.equal(resolveTierForDeposit({ id: 'tier-1', payUsd: 1, creditUsd: 1 }, 'buyer'), null);
  const buyerTier5 = resolveTierForDeposit({ id: 'buyer-tier-5', payUsd: 5, creditUsd: 999 }, 'buyer');
  assert.ok(buyerTier5);
  assert.equal(BUYER_DEPOSIT_TIERS.length, 6);
  assert.equal(buyerTier5.payUsd, 5);
  assert.equal(buyerTier5.creditUsd, 5);
});

test('Buyer Razorpay credit deposit, verify_razorpay wallet credit, WALLET instant key checkout, and permission enforcement', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevRzpEn = process.env.RAZORPAY_ENABLED;
  const prevRzpId = process.env.RAZORPAY_KEY_ID;
  const prevRzpSec = process.env.RAZORPAY_KEY_SECRET;
  const prevSupUrl = process.env.SUPPLIER_API_URL;
  const prevSupTok = process.env.SUPPLIER_API_TOKEN;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  process.env.RAZORPAY_ENABLED = 'true';
  process.env.RAZORPAY_KEY_ID = 'rzp_test_BuyerKey123';
  process.env.RAZORPAY_KEY_SECRET = 'sec_test_BuyerSecret123';
  process.env.SUPPLIER_API_URL = 'https://mock-supplier.example/api/v1';
  process.env.SUPPLIER_API_TOKEN = 'mock-sup-tok';

  let buyerBalance = 5;
  let buyerPermissions = { ...DEFAULT_BUYER_PERMISSIONS, _configured: true };
  let buyerDiscount = 20;
  let insertedDeposit = null;
  let depositCompleted = false;
  let insertedOrder = null;
  let supplierCalls = 0;
  const idemStore = new Map();

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;

    if (url.includes('/rest/v1/montage_sessions')) {
      return new Response(
        JSON.stringify([{ account_id: 'buyer-wallet-1', expires_at: new Date(Date.now() + 3600000).toISOString() }]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_accounts?role=eq.owner')) {
      return new Response(JSON.stringify([{ username: 'mc_owner' }]), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_accounts')) {
      return new Response(
        JSON.stringify([
          {
            id: 'buyer-wallet-1',
            username: 'wallet_buyer',
            email: 'walletbuyer@example.com',
            role: 'buyer',
            balance_usd: buyerBalance,
            uplink: 'self_signup',
            status: 'ACTIVE',
            permissions: buyerPermissions,
            discount_percent: buyerDiscount,
            allowed_products: [],
            created_at: '2026-12-09T00:00:00Z'
          }
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_config')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_products')) {
      return new Response(
        JSON.stringify([
          {
            id: 'sup-200001-beta',
            name: 'Montage Apex Panel',
            platform: 'PC',
            version: '2.0.0',
            download_url: 'https://example.com/dl',
            status: 'ACTIVE',
            supplier_product_id: 200001,
            source: 'supplier',
            variants: [{ id: 'dur-77', slot: '1 Day', days: 1, priceUsd: 5, supplierPriceUsd: 1.5, durationId: 77, stock: 10 }]
          }
        ]),
        { status: 200 }
      );
    }
    if (url === 'https://api.razorpay.com/v1/orders' && method === 'POST') {
      assert.equal(body.amount, 45000);
      assert.equal(body.currency, 'INR');
      return new Response(
        JSON.stringify({ id: 'order_BuyerDep5', amount: 45000, currency: 'INR', status: 'created' }),
        { status: 200 }
      );
    }
    if (url === 'https://api.razorpay.com/v1/payments/pay_BuyerDep5') {
      return new Response(
        JSON.stringify({ id: 'pay_BuyerDep5', order_id: 'order_BuyerDep5', amount: 45000, currency: 'INR', status: 'captured' }),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_idempotency?idem_key=eq.') && method === 'GET') {
      const k = decodeURIComponent(url.split('idem_key=eq.')[1].split('&')[0]);
      return new Response(JSON.stringify(idemStore.has(k) ? [idemStore.get(k)] : []), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_idempotency')) {
      idemStore.set(body.idem_key, { idem_key: body.idem_key, response_json: body.response_json });
      return new Response('', { status: 201 });
    }
    if (url.includes('/rest/v1/montage_buyer_orders?payment_ref=') || url.includes('/rest/v1/montage_deposits?utr=')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_deposits?payment_id=eq.') && method === 'GET') {
      return new Response(
        JSON.stringify([
          {
            id: 'dep-uuid-5',
            payment_id: insertedDeposit.payment_id,
            username: 'wallet_buyer',
            credit_usd: 5,
            payable_inr: 450,
            utr: 'order_BuyerDep5',
            status: depositCompleted ? 'COMPLETED' : 'PENDING'
          }
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_deposits?id=eq.') && method === 'PATCH') {
      return new Response(null, { status: 204 });
    }
    if (url.includes('/rest/v1/montage_deposits') && method === 'POST') {
      insertedDeposit = body;
      return new Response('', { status: 201 });
    }
    if (url.includes('/rest/v1/rpc/rpc_montage_review_deposit')) {
      buyerBalance = Math.round((buyerBalance + 5) * 100) / 100;
      depositCompleted = true;
      return new Response(JSON.stringify({ success: true, status: 'COMPLETED', newBalanceUsd: buyerBalance }), { status: 200 });
    }
    if (url.includes('/rest/v1/rpc/rpc_montage_reserve_mint')) {
      const charged = Math.round(body.p_unit_price_usd * body.p_quantity * ((100 - buyerDiscount) / 100) * 100) / 100;
      if (buyerBalance < charged) {
        return new Response(JSON.stringify({ success: false, error: 'Insufficient balance.' }), { status: 200 });
      }
      buyerBalance = Math.round((buyerBalance - charged) * 100) / 100;
      return new Response(
        JSON.stringify({
          success: true,
          orderRef: body.p_idem_key || 'MC_ORD_MOCK',
          totalCostUsd: charged,
          supplierCostUsd: body.p_supplier_unit_cost_usd,
          profitUsd: charged - body.p_supplier_unit_cost_usd,
          remainingBalanceUsd: buyerBalance,
          product: 'Montage Apex Panel',
          plan: '1 Day'
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/generate_key.php')) {
      supplierCalls += 1;
      assert.equal(body.duration_id, 77);
      return new Response(JSON.stringify({ ok: true, keys: ['BUYER-WALLET-KEY-101'] }), { status: 200 });
    }
    if (url.includes('/rest/v1/rpc/rpc_montage_finalize_mint')) {
      return new Response(
        JSON.stringify({
          success: true,
          keys: body.p_keys,
          totalCostUsd: body.p_client_price_usd,
          supplierCostUsd: body.p_supplier_cost_usd,
          profitUsd: body.p_client_price_usd - body.p_supplier_cost_usd,
          remainingBalanceUsd: buyerBalance,
          product: body.p_product_name,
          plan: body.p_plan_duration
        }),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_buyer_orders') && method === 'POST') {
      insertedOrder = body;
      return new Response('', { status: 201 });
    }
    if (url.includes('/rest/v1/montage_activities') && method === 'POST') {
      return new Response('', { status: 201 });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    // 1. Legacy non-Razorpay deposit methods are rejected (400)
    const legacyMethodRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-tok' },
        body: JSON.stringify({
          action: 'deposit',
          tier: { id: 'buyer-tier-5', payUsd: 5, creditUsd: 5 },
          method: 'UPI'
        })
      })
    );
    assert.equal(legacyMethodRes.status, 400);

    // 2. Buyer credit deposit rejects reseller bonus tier
    const badTierRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-tok' },
        body: JSON.stringify({
          action: 'deposit',
          tier: { id: 'tier-1', payUsd: 1, creditUsd: 3 },
          method: 'RAZORPAY'
        })
      })
    );
    assert.equal(badTierRes.status, 400);

    // 3. Buyer credit deposit via Razorpay creates 1:1 PENDING order & returns checkout session ($5 -> ₹450 = 45000 paise)
    const goodDepRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-tok' },
        body: JSON.stringify({
          action: 'deposit',
          tier: { id: 'buyer-tier-5', payUsd: 5, creditUsd: 99 },
          method: 'RAZORPAY'
        })
      })
    );
    assert.equal(goodDepRes.status, 200);
    const depBody = await goodDepRes.json();
    assert.equal(depBody.razorpay.keyId, 'rzp_test_BuyerKey123');
    assert.equal(depBody.razorpay.orderId, 'order_BuyerDep5');
    assert.equal(depBody.razorpay.amountPaise, 45000);
    assert.equal(insertedDeposit.pay_usd, 5);
    assert.equal(insertedDeposit.credit_usd, 5);
    assert.equal(insertedDeposit.status, 'PENDING');

    // 4. Verify Razorpay signature credits buyer wallet ($5 + $5 = $10)
    const depSig = crypto
      .createHmac('sha256', 'sec_test_BuyerSecret123')
      .update('order_BuyerDep5|pay_BuyerDep5')
      .digest('hex');
    const verDepRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-tok' },
        body: JSON.stringify({
          action: 'verify_razorpay',
          razorpay_order_id: 'order_BuyerDep5',
          razorpay_payment_id: 'pay_BuyerDep5',
          razorpay_signature: depSig
        })
      })
    );
    assert.equal(verDepRes.status, 200);
    const verDepBody = await verDepRes.json();
    assert.equal(verDepBody.fulfilled, true);
    assert.equal(verDepBody.balanceUsd, 10);

    // 5. WALLET checkout mints key immediately using newly credited balance ($10 - $4 = $6)
    const walletOrderRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-tok' },
        body: JSON.stringify({
          action: 'order',
          productId: 'sup-200001-beta',
          planSlot: '1 Day',
          buyerEmail: 'walletbuyer@example.com',
          method: 'WALLET'
        })
      })
    );
    assert.equal(walletOrderRes.status, 200);
    const walletBody = await walletOrderRes.json();
    assert.equal(walletBody.order.status, 'COMPLETED');
    assert.equal(walletBody.order.key, 'BUYER-WALLET-KEY-101');
    assert.equal(walletBody.remainingBalanceUsd, 6);
    assert.equal(supplierCalls, 1);
    assert.equal(insertedOrder.status, 'COMPLETED');
    assert.equal(insertedOrder.license_key, 'BUYER-WALLET-KEY-101');

    // 6. Revoking buyer permissions blocks deposit & WALLET checkout with 403
    buyerPermissions = { ...DEFAULT_BUYER_PERMISSIONS, _configured: true, addBalance: false, deposits: false, generateKeys: false };
    const blockedDepRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-tok' },
        body: JSON.stringify({
          action: 'deposit',
          tier: { id: 'buyer-tier-1', payUsd: 1, creditUsd: 1 },
          method: 'RAZORPAY'
        })
      })
    );
    assert.equal(blockedDepRes.status, 403);

    const blockedWalletRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-tok' },
        body: JSON.stringify({
          action: 'order',
          productId: 'sup-200001-beta',
          planSlot: '1 Day',
          buyerEmail: 'walletbuyer@example.com',
          method: 'WALLET'
        })
      })
    );
    assert.equal(blockedWalletRes.status, 403);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
    restoreEnv('RAZORPAY_ENABLED', prevRzpEn);
    restoreEnv('RAZORPAY_KEY_ID', prevRzpId);
    restoreEnv('RAZORPAY_KEY_SECRET', prevRzpSec);
    restoreEnv('SUPPLIER_API_URL', prevSupUrl);
    restoreEnv('SUPPLIER_API_TOKEN', prevSupTok);
  }
});

test('Admin review_deposit/review_order block unpaid Razorpay bypass, loadSystemConfig strips legacy UPI fields, and cancel_razorpay removes abandoned drafts', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevRzpEn = process.env.RAZORPAY_ENABLED;
  const prevRzpId = process.env.RAZORPAY_KEY_ID;
  const prevRzpSec = process.env.RAZORPAY_KEY_SECRET;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  process.env.RAZORPAY_ENABLED = 'true';
  process.env.RAZORPAY_KEY_ID = 'rzp_test_GuardKey123';
  process.env.RAZORPAY_KEY_SECRET = 'sec_test_GuardSecret123';

  let deletedDeposit = false;
  let deletedOrder = false;
  let depositPaid = false;

  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || 'GET').toUpperCase();

    if (u.includes('/rest/v1/montage_sessions')) {
      return new Response(
        JSON.stringify([{
          username: 'root_owner',
          account: {
            id: 'owner-uuid',
            username: 'root_owner',
            email: 'owner@montage.test',
            role: 'owner',
            balance_usd: 0,
            uplink: 'system',
            status: 'ACTIVE',
            permissions: {}
          }
        }]),
        { status: 200 }
      );
    }
    if (u.includes('/rest/v1/montage_config')) {
      return new Response(
        JSON.stringify([
          {
            key: 'system_settings',
            value: {
              brandName: 'MONTAGE',
              usdtToInrRate: 90,
              upiId: 'legacy@ybl',
              trc20Address: 'TLEGACY'
            }
          }
        ]),
        { status: 200 }
      );
    }
    if (u.includes('/rest/v1/montage_products')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (u.includes('/rest/v1/montage_idempotency?idem_key=eq.')) {
      const key = decodeURIComponent(u.split('idem_key=eq.')[1].split('&')[0]);
      if (method === 'DELETE') return new Response(null, { status: 204 });
      if (key === 'rzp_order:order_UnpaidDep') {
        return new Response(
          JSON.stringify([{ idem_key: key, response_json: { kind: 'deposit', internalId: 'MC_DEP_UNPAID', amountPaise: 9000, username: 'root_owner' } }]),
          { status: 200 }
        );
      }
      if (key === 'rzp_order:order_UnpaidOrd') {
        return new Response(
          JSON.stringify([{ idem_key: key, response_json: { kind: 'buyer_order', internalId: 'MC_ORD_UNPAID', amountPaise: 18000, username: 'buyer_u' } }]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (u.includes('/rest/v1/montage_buyer_orders?payment_ref=') || u.includes('/rest/v1/montage_deposits?utr=')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (u.includes('/rest/v1/montage_deposits')) {
      if (method === 'DELETE') {
        deletedDeposit = true;
        return new Response(null, { status: 204 });
      }
      return new Response(
        JSON.stringify([{
          id: 'dep-uuid-unpaid',
          payment_id: 'MC_DEP_UNPAID',
          username: 'root_owner',
          credit_usd: 1,
          payable_inr: 90,
          method: 'Razorpay',
          utr: 'order_UnpaidDep',
          status: 'PENDING'
        }]),
        { status: 200 }
      );
    }
    if (u.includes('/rest/v1/montage_buyer_orders')) {
      if (method === 'DELETE') {
        deletedOrder = true;
        return new Response(null, { status: 204 });
      }
      return new Response(
        JSON.stringify([{
          id: 'MC_ORD_UNPAID',
          buyer_username: 'buyer_u',
          product_id: 'p1',
          product_name: 'TestApp',
          plan_slot: '1 Day',
          duration_id: 1,
          amount_inr: 180,
          method: 'Razorpay',
          payment_ref: 'order_UnpaidOrd',
          status: 'PENDING',
          license_key: 'PENDING_REVIEW'
        }]),
        { status: 200 }
      );
    }
    if (u.includes('/rest/v1/montage_accounts?role=eq.owner')) {
      return new Response(JSON.stringify([{ username: 'root_owner' }]), { status: 200 });
    }
    if (u.includes('/rest/v1/montage_accounts?username=eq.')) {
      return new Response(JSON.stringify([{ balance_usd: 1 }]), { status: 200 });
    }
    if (u.includes('/rest/v1/rpc/rpc_montage_review_deposit')) {
      return new Response(JSON.stringify({ success: true, status: 'COMPLETED', newBalanceUsd: 1 }), { status: 200 });
    }
    if (u.includes('/orders/order_UnpaidDep/payments')) {
      return new Response(
        JSON.stringify({
          items: depositPaid
            ? [{ id: 'pay_NowCaptured', order_id: 'order_UnpaidDep', amount: 9000, currency: 'INR', status: 'captured' }]
            : []
        }),
        { status: 200 }
      );
    }
    if (u.includes('/orders/order_UnpaidOrd/payments')) {
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    }
    if (u === 'https://api.razorpay.com/v1/orders' && method === 'POST') {
      return new Response(JSON.stringify({ error: { description: 'Authentication failed' } }), { status: 401 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  try {
    // 1. loadSystemConfig strips legacy upiId/trc20Address even if present in DB
    const pubRes = await routerGet(new Request('https://montage.test/api/router?route=portal/public'));
    assert.equal(pubRes.status, 200);
    const pubJson = await pubRes.json();
    assert.equal('upiId' in pubJson.system, false);
    assert.equal('trc20Address' in pubJson.system, false);

    // 2. Admin review_deposit (COMPLETED) blocks unpaid Razorpay deposit -> 409
    const depBypassRes = await routerPost(
      new Request('https://montage.test/api/router?route=admin/action', {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ type: 'review_deposit', depositId: 'dep-uuid-unpaid', decision: 'COMPLETED' })
      })
    );
    assert.equal(depBypassRes.status, 409);

    // 3. Admin review_order (COMPLETED) blocks unpaid Razorpay order -> 409
    const ordBypassRes = await routerPost(
      new Request('https://montage.test/api/router?route=admin/action', {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ type: 'review_order', orderId: 'MC_ORD_UNPAID', decision: 'COMPLETED' })
      })
    );
    assert.equal(ordBypassRes.status, 409);

    // 4. Cancelling an abandoned unpaid order removes it cleanly
    const cancelOrdRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ action: 'cancel_razorpay', orderId: 'MC_ORD_UNPAID', razorpayOrderId: 'order_UnpaidOrd' })
      })
    );
    assert.equal(cancelOrdRes.status, 200);
    const cancelOrdBody = await cancelOrdRes.json();
    assert.equal(cancelOrdBody.cancelled, true);
    assert.equal(deletedOrder, true);

    // 5. Rejecting/cancelling a captured Razorpay deposit refuses delete and fulfills instead (409 on admin reject)
    depositPaid = true;
    const rejectPaidRes = await routerPost(
      new Request('https://montage.test/api/router?route=admin/action', {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ type: 'review_deposit', depositId: 'dep-uuid-unpaid', decision: 'REJECTED' })
      })
    );
    assert.equal(rejectPaidRes.status, 409);
    assert.equal(deletedDeposit, false);

    // 6. POST /api/deposits awaits submitDepositRequest and surfaces Razorpay 401 JSON cleanly
    const depAuthErrRes = await routerPost(
      new Request('https://montage.test/api/router?route=deposits', {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ action: 'create', tier: { id: 'tier-1', payUsd: 1, creditUsd: 1 }, method: 'RAZORPAY' })
      })
    );
    assert.equal(depAuthErrRes.status, 500);
    const depAuthBody = await depAuthErrRes.json();
    assert.equal(depAuthBody.success, false);
    assert.match(depAuthBody.error, /Razorpay API authentication failed/i);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
    restoreEnv('RAZORPAY_ENABLED', prevRzpEn);
    restoreEnv('RAZORPAY_KEY_ID', prevRzpId);
    restoreEnv('RAZORPAY_KEY_SECRET', prevRzpSec);
  }
});

test('Server rate limiter, IP fingerprinting, 429 headers, duplicate burst guard, and 413 payload caps work cleanly', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  resetRateLimitsForTests();

  const idemStore = new Map();
  const mintIdemStore = new Map();
  let buyerOrderMintCount = 0;
  let mintFinalizeCount = 0;
  let productFetchCount = 0;

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url.includes('/rest/v1/rpc/rpc_montage_login')) {
      return new Response(JSON.stringify({ success: false, error: 'Invalid credentials.' }), { status: 200 });
    }
    if (url.includes('/rest/v1/rpc/rpc_montage_verify_license')) {
      return new Response(JSON.stringify({ success: false, code: 404, error: 'Invalid license key.' }), { status: 200 });
    }
    if (url.includes('/rest/v1/rpc/rpc_montage_buyer_self_reset')) {
      return new Response(JSON.stringify({ success: false, code: 404, error: 'License key not found.' }), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_sessions')) {
      return new Response(
        JSON.stringify([{ account_id: 'owner-uuid-1', expires_at: new Date(Date.now() + 3600000).toISOString() }]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_accounts')) {
      return new Response(
        JSON.stringify([
          {
            id: 'owner-uuid-1',
            username: 'mc_owner',
            email: 'owner@example.com',
            role: 'owner',
            balance_usd: 100,
            uplink: 'system',
            status: 'ACTIVE',
            permissions: {}
          }
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_products')) {
      productFetchCount += 1;
      return new Response(
        JSON.stringify([
          {
            id: 'p1',
            name: 'Test Product',
            platform: 'Android',
            version: '1.0',
            download_url: '',
            status: 'ACTIVE',
            variants: [{ id: 'v1', slot: '1 Day', days: 1, priceUsd: 1, stock: 10 }]
          }
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/rpc/rpc_montage_reserve_mint')) {
      buyerOrderMintCount += 1;
      const fullIdemKey = body?.p_idem_key ? `${body.p_actor_username || ''}:${body.p_idem_key}` : '';
      if (fullIdemKey && mintIdemStore.has(fullIdemKey)) {
        return new Response(JSON.stringify({ success: true, idempotent: true, ...mintIdemStore.get(fullIdemKey) }), {
          status: 200
        });
      }
      return new Response(JSON.stringify({ success: true, orderRef: 'ORD-BURST-1', totalCostUsd: 1, supplierCostUsd: 1 }), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_idempotency')) {
      const match = /idem_key=eq\.([^&]+)/.exec(url);
      const urlKey = match ? decodeURIComponent(match[1]) : '';
      if (method === 'POST' && body?.idem_key) {
        if (!url.includes('on_conflict=') && idemStore.has(body.idem_key)) {
          return new Response(JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint' }), {
            status: 409
          });
        }
        idemStore.set(body.idem_key, { ...body, created_at: new Date().toISOString() });
        return new Response(null, { status: 204 });
      }
      if (method === 'PATCH' && urlKey) {
        const existing = idemStore.get(urlKey) ?? { idem_key: urlKey };
        idemStore.set(urlKey, { ...existing, ...body });
        return new Response(null, { status: 204 });
      }
      if (method === 'DELETE' && urlKey) {
        idemStore.delete(urlKey);
        return new Response(null, { status: 204 });
      }
      const row = idemStore.get(urlKey);
      return new Response(JSON.stringify(row ? [row] : []), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_buyer_orders')) {
      return new Response(null, { status: 204 });
    }
    if (url.includes('/rest/v1/rpc/rpc_montage_finalize_mint')) {
      mintFinalizeCount += 1;
      const resultPayload = {
        success: true,
        keys: ['MONTAGE-TEST-0001-0001'],
        totalCostUsd: 1,
        remainingBalanceUsd: 99,
        product: 'Test Product',
        plan: '1 Day'
      };
      if (body?.p_idem_key) {
        mintIdemStore.set(`${body.p_actor_username || ''}:${body.p_idem_key}`, resultPayload);
      }
      return new Response(JSON.stringify(resultPayload), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_config')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_licenses')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };

  try {
    // 1. Privacy-safe IP hashing
    const reqIpA = new Request('https://montage.test/api/router', {
      headers: { 'x-vercel-forwarded-for': '203.0.113.42, 10.0.0.1' }
    });
    const fpA = getClientIpFingerprint(reqIpA);
    assert.ok(fpA.startsWith('ip_'));
    assert.equal(fpA.includes('203.0.113.42'), false);
    assert.equal(getClientIpFingerprint(reqIpA), fpA);

    // 2. Direct enforceRateLimit returns 429 + Retry-After + X-RateLimit headers
    for (let i = 0; i < 3; i++) {
      const ok = enforceRateLimit(reqIpA, { bucket: 'unit_test_bucket', limit: 3, windowMs: 60_000 });
      assert.equal(ok.blockedResponse, null);
    }
    const blocked = enforceRateLimit(reqIpA, { bucket: 'unit_test_bucket', limit: 3, windowMs: 60_000 });
    assert.ok(blocked.blockedResponse);
    assert.equal(blocked.blockedResponse.status, 429);
    assert.ok(Number(blocked.blockedResponse.headers.get('retry-after')) >= 1);
    assert.equal(blocked.blockedResponse.headers.get('x-ratelimit-remaining'), '0');

    // 3. Duplicate burst cooldown blocks repeated non-idempotent payload
    const firstBurst = guardDuplicateBurst('keys_gen:seller1:prod1', 1500);
    const secondBurst = guardDuplicateBurst('keys_gen:seller1:prod1', 1500);
    assert.equal(firstBurst.allowed, true);
    assert.equal(secondBurst.allowed, false);

    // 3b. Limiter key suffixes are hashed/bounded against oversized client input
    const hugeKey = resolveRateLimitKey(reqIpA, {
      scope: 'ip+key',
      keySuffix: 'A'.repeat(4096)
    });
    assert.ok(hugeKey.length < 70);
    assert.equal(hugeKey.includes('AAAA'), false);

    // 4. Triple-gate login protection: IP+username (>6), global username across IPs (>90), per-IP spray (>30)
    for (let i = 0; i < 6; i++) {
      const res = await routerPost(
        new Request('https://montage.test/api/router?route=auth/login', {
          method: 'POST',
          headers: { 'x-forwarded-for': '198.51.100.10' },
          body: JSON.stringify({ username: 'single_ip_victim', password: 'wrong' })
        })
      );
      assert.equal(res.status, 401);
    }
    const ipUserLocked = await routerPost(
      new Request('https://montage.test/api/router?route=auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.10' },
        body: JSON.stringify({ username: 'single_ip_victim', password: 'wrong' })
      })
    );
    assert.equal(ipUserLocked.status, 429);

    // Single IP cannot lock out another client's legitimate access to single_ip_victim
    const otherIpRetry = await routerPost(
      new Request('https://montage.test/api/router?route=auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.103.50' },
        body: JSON.stringify({ username: 'single_ip_victim', password: 'wrong' })
      })
    );
    assert.equal(otherIpRetry.status, 401);

    for (let i = 0; i < 90; i++) {
      const res = await routerPost(
        new Request('https://montage.test/api/router?route=auth/login', {
          method: 'POST',
          headers: { 'x-forwarded-for': `198.51.100.${i + 20}` },
          body: JSON.stringify({ username: 'victim_owner', password: 'wrong' })
        })
      );
      assert.equal(res.status, 401);
    }
    const loginLocked = await routerPost(
      new Request('https://montage.test/api/router?route=auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.200' },
        body: JSON.stringify({ username: 'victim_owner', password: 'wrong' })
      })
    );
    assert.equal(loginLocked.status, 429);

    for (let i = 0; i < 30; i++) {
      const sprayRes = await routerPost(
        new Request('https://montage.test/api/router?route=auth/login', {
          method: 'POST',
          headers: { 'x-vercel-forwarded-for': '198.51.102.5' },
          body: JSON.stringify({ username: `stuff_user_${i}`, password: 'wrong' })
        })
      );
      assert.equal(sprayRes.status, 401);
    }
    const ipSprayLocked = await routerPost(
      new Request('https://montage.test/api/router?route=auth/login', {
        method: 'POST',
        headers: { 'x-vercel-forwarded-for': '198.51.102.5' },
        body: JSON.stringify({ username: 'stuff_user_30', password: 'wrong' })
      })
    );
    assert.equal(ipSprayLocked.status, 429);

    // 4b. Concurrent login attempts reserve slots atomically (93 parallel failures -> 90 get 401, 3 get 429)
    const parallelLogins = await Promise.all(
      Array.from({ length: 93 }, (_, idx) =>
        routerPost(
          new Request('https://montage.test/api/router?route=auth/login', {
            method: 'POST',
            headers: { 'x-forwarded-for': `198.51.101.${idx + 1}` },
            body: JSON.stringify({ username: 'concurrent_victim', password: 'wrong' })
          })
        )
      )
    );
    const statuses401 = parallelLogins.filter((r) => r.status === 401).length;
    const statuses429 = parallelLogins.filter((r) => r.status === 429).length;
    assert.equal(statuses401, 90);
    assert.equal(statuses429, 3);

    // 4c. Storefront WALLET order with idempotencyKey replays exact order without double-minting
    const countBeforeBuyerOrd = buyerOrderMintCount;
    const ordReqPayload = JSON.stringify({
      action: 'order',
      productId: 'p1',
      planSlot: '1 Day',
      buyerEmail: 'buyer@example.com',
      method: 'WALLET',
      idempotencyKey: 'ord_retry_same_intent'
    });
    const ordFirst = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer mc_sess_owner', 'x-vercel-forwarded-for': '203.0.113.71' },
        body: ordReqPayload
      })
    );
    const ordRetry = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer mc_sess_owner', 'x-vercel-forwarded-for': '203.0.113.71' },
        body: ordReqPayload
      })
    );
    assert.equal(ordFirst.status, 200);
    assert.equal(ordRetry.status, 200);
    const ordFirstBody = await ordFirst.json();
    const ordRetryBody = await ordRetry.json();
    assert.equal(ordRetryBody.idempotent, true);
    assert.equal(ordRetryBody.order.id, ordFirstBody.order.id);
    assert.equal(buyerOrderMintCount - countBeforeBuyerOrd, 1);

    // 5. Buyer public key verification action rate limit (20/min per IP -> 21st is 429)
    for (let i = 0; i < 20; i++) {
      const vr = await routerPost(
        new Request('https://montage.test/api/router?route=buyer/public', {
          method: 'POST',
          headers: { 'x-vercel-forwarded-for': '203.0.113.77' },
          body: JSON.stringify({ action: 'verify', licenseKey: `TEST-KEY-${i}` })
        })
      );
      assert.equal(vr.status, 404);
    }
    const vrBlocked = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { 'x-vercel-forwarded-for': '203.0.113.77' },
        body: JSON.stringify({ action: 'verify', licenseKey: 'TEST-KEY-20' })
      })
    );
    assert.equal(vrBlocked.status, 429);

    // 6. Oversized payload returns 413 Payload Too Large
    const hugeRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { 'x-vercel-forwarded-for': '203.0.113.88' },
        body: JSON.stringify({ action: 'verify', licenseKey: 'A'.repeat(140 * 1024) })
      })
    );
    assert.equal(hugeRes.status, 413);

    // 7. keys/generate clears burst on failed request and blocks rapid identical repeat after success (and distinguishes devicesMax)
    const badMint = await routerPost(
      new Request('https://montage.test/api/router?route=keys/generate', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_owner',
          'x-vercel-forwarded-for': '203.0.113.90'
        },
        body: JSON.stringify({ productId: 'missing-prod', planSlot: '1 Day', quantity: 1 })
      })
    );
    assert.equal(badMint.status, 400);
    // Retry immediately after failure is NOT blocked by duplicate guard
    const retryBadMint = await routerPost(
      new Request('https://montage.test/api/router?route=keys/generate', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_owner',
          'x-vercel-forwarded-for': '203.0.113.90'
        },
        body: JSON.stringify({ productId: 'missing-prod', planSlot: '1 Day', quantity: 1 })
      })
    );
    assert.equal(retryBadMint.status, 400);

    const okMint = await routerPost(
      new Request('https://montage.test/api/router?route=keys/generate', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_owner',
          'x-vercel-forwarded-for': '203.0.113.90'
        },
        body: JSON.stringify({ productId: 'p1', planSlot: '1 Day', quantity: 1, devicesMax: 1 })
      })
    );
    assert.equal(okMint.status, 200);
    const dupMintBlocked = await routerPost(
      new Request('https://montage.test/api/router?route=keys/generate', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_owner',
          'x-vercel-forwarded-for': '203.0.113.90'
        },
        body: JSON.stringify({ productId: 'p1', planSlot: '1 Day', quantity: 1, devicesMax: 1 })
      })
    );
    assert.equal(dupMintBlocked.status, 429);
    const diffDevicesMint = await routerPost(
      new Request('https://montage.test/api/router?route=keys/generate', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_owner',
          'x-vercel-forwarded-for': '203.0.113.90'
        },
        body: JSON.stringify({ productId: 'p1', planSlot: '1 Day', quantity: 1, devicesMax: 2 })
      })
    );
    assert.equal(diffDevicesMint.status, 200);

    // 7b. keys/generate with explicit idempotencyKey replays result without double-finalizing
    const finalizeBefore7b = mintFinalizeCount;
    const idemMintPayload = JSON.stringify({
      productId: 'p1',
      planSlot: '1 Day',
      quantity: 1,
      devicesMax: 1,
      idempotencyKey: 'key_gen_idem_retry_1'
    });
    const idemMint1 = await routerPost(
      new Request('https://montage.test/api/router?route=keys/generate', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_owner',
          'x-vercel-forwarded-for': '203.0.113.91'
        },
        body: idemMintPayload
      })
    );
    const idemMint2 = await routerPost(
      new Request('https://montage.test/api/router?route=keys/generate', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_owner',
          'x-vercel-forwarded-for': '203.0.113.91'
        },
        body: idemMintPayload
      })
    );
    assert.equal(idemMint1.status, 200);
    assert.equal(idemMint2.status, 200);
    const idemMint1Body = await idemMint1.json();
    const idemMint2Body = await idemMint2.json();
    assert.deepEqual(idemMint2Body.keys, idemMint1Body.keys);
    assert.equal(idemMint2Body.idempotent, true);
    assert.equal(mintFinalizeCount - finalizeBefore7b, 1);

    // 8. portal/state?fresh=1 allows 10 live cache bypasses then degrades smoothly to 200 cached reads
    const prevNodeEnv8 = process.env.NODE_ENV;
    process.env.SUPABASE_URL = 'https://cache-verify.supabase.co';
    process.env.NODE_ENV = 'production';
    try {
      const warmSt = await routerGet(
        new Request('https://montage.test/api/router?route=portal/state', {
          headers: { 'x-vercel-forwarded-for': '203.0.113.95' }
        })
      );
      assert.equal(warmSt.status, 200);

      const prodBeforeFresh = productFetchCount;
      for (let i = 0; i < 10; i++) {
        const stOk = await routerGet(
          new Request('https://montage.test/api/router?route=portal/state&fresh=1', {
            headers: { 'x-vercel-forwarded-for': '203.0.113.95' }
          })
        );
        assert.equal(stOk.status, 200);
      }
      assert.equal(productFetchCount - prodBeforeFresh, 10);

      const prodBeforeDowngrade = productFetchCount;
      const stDowngraded = await routerGet(
        new Request('https://montage.test/api/router?route=portal/state&fresh=1', {
          headers: { 'x-vercel-forwarded-for': '203.0.113.95' }
        })
      );
      assert.equal(stDowngraded.status, 200);
      assert.equal(productFetchCount, prodBeforeDowngrade);
    } finally {
      process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
      restoreEnv('NODE_ENV', prevNodeEnv8);
    }

    // 9. Direct Vercel route /api/v1/verify_key enforces per-key throttle
    for (let i = 0; i < 25; i++) {
      await v1VerifyPost(
        new Request('https://montage.test/api/v1/verify_key', {
          method: 'POST',
          headers: { 'x-vercel-forwarded-for': '203.0.113.96' },
          body: JSON.stringify({ key: 'RATE-LIMIT-KEY', hwid: 'HWID-1' })
        })
      );
    }
    const v1Blocked = await v1VerifyPost(
      new Request('https://montage.test/api/v1/verify_key', {
        method: 'POST',
        headers: { 'x-vercel-forwarded-for': '203.0.113.96' },
        body: JSON.stringify({ key: 'RATE-LIMIT-KEY', hwid: 'HWID-1' })
      })
    );
    assert.equal(v1Blocked.status, 429);

    // 10. buyer/public reset_hwid uses ip+key scope so one IP cannot block another IP's reset
    for (let i = 0; i < 6; i++) {
      const rReset = await routerPost(
        new Request('https://montage.test/api/router?route=buyer/public', {
          method: 'POST',
          headers: { 'x-vercel-forwarded-for': '203.0.113.80' },
          body: JSON.stringify({ action: 'reset_hwid', licenseKey: 'RESET-TEST-1' })
        })
      );
      assert.equal(rReset.status, 404);
    }
    const rResetLocked = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { 'x-vercel-forwarded-for': '203.0.113.80' },
        body: JSON.stringify({ action: 'reset_hwid', licenseKey: 'RESET-TEST-1' })
      })
    );
    assert.equal(rResetLocked.status, 429);

    const rResetOtherIp = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { 'x-vercel-forwarded-for': '203.0.113.81' },
        body: JSON.stringify({ action: 'reset_hwid', licenseKey: 'RESET-TEST-1' })
      })
    );
    assert.equal(rResetOtherIp.status, 404);
  } finally {
    resetRateLimitsForTests();
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
  }
});

test('Reseller downline ban moderation enforces strict downline isolation and keeps balance Owner-only', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  resetRateLimitsForTests();

  const patchedStatuses = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url.includes('/rest/v1/montage_sessions') && method === 'GET') {
      return new Response(
        JSON.stringify([{ account_id: 'reseller-1', expires_at: new Date(Date.now() + 3600000).toISOString() }]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_sessions') && method === 'DELETE') {
      return new Response(null, { status: 204 });
    }
    if (url.includes('/rest/v1/montage_accounts') && method === 'GET') {
      return new Response(
        JSON.stringify([
          {
            id: 'reseller-1',
            username: 'seller_parent',
            email: 'p@example.com',
            role: 'reseller',
            balance_usd: 50,
            uplink: 'mc_owner',
            status: 'ACTIVE',
            permissions: { subResellers: true }
          },
          {
            id: 'reseller-child',
            username: 'seller_child',
            email: 'c@example.com',
            role: 'reseller',
            balance_usd: 5,
            uplink: 'seller_parent',
            status: 'ACTIVE',
            permissions: {}
          },
          {
            id: 'reseller-other',
            username: 'other_seller',
            email: 'o@example.com',
            role: 'reseller',
            balance_usd: 5,
            uplink: 'mc_owner',
            status: 'ACTIVE',
            permissions: {}
          },
          {
            id: 'owner-1',
            username: 'mc_owner',
            email: 'owner@example.com',
            role: 'owner',
            balance_usd: 0,
            uplink: 'system',
            status: 'ACTIVE',
            permissions: {}
          }
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_accounts') && method === 'PATCH') {
      patchedStatuses.push({ url, status: body?.status });
      return new Response(null, { status: 204 });
    }
    if (url.includes('/rest/v1/montage_activities')) {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };

  try {
    const downlineBan = await routerPost(
      new Request('https://montage.test/api/router?route=accounts/manage', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_parent',
          'x-vercel-forwarded-for': '203.0.113.210'
        },
        body: JSON.stringify({ type: 'ban', targetUsername: 'seller_child', action: 'BAN' })
      })
    );
    assert.equal(downlineBan.status, 200);
    assert.equal(patchedStatuses.length, 1);
    assert.equal(patchedStatuses[0].status, 'BANNED');

    const crossBranchBan = await routerPost(
      new Request('https://montage.test/api/router?route=accounts/manage', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_parent',
          'x-vercel-forwarded-for': '203.0.113.210'
        },
        body: JSON.stringify({ type: 'ban', targetUsername: 'other_seller', action: 'BAN' })
      })
    );
    assert.equal(crossBranchBan.status, 403);

    const ownerBan = await routerPost(
      new Request('https://montage.test/api/router?route=accounts/manage', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_parent',
          'x-vercel-forwarded-for': '203.0.113.210'
        },
        body: JSON.stringify({ type: 'ban', targetUsername: 'mc_owner', action: 'BAN' })
      })
    );
    assert.equal(ownerBan.status, 403);

    const resellerBalAttempt = await routerPost(
      new Request('https://montage.test/api/router?route=accounts/manage', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer mc_sess_parent',
          'x-vercel-forwarded-for': '203.0.113.210'
        },
        body: JSON.stringify({ type: 'balance', targetUsername: 'seller_child', amountUsd: 5, mode: 'add' })
      })
    );
    assert.equal(resellerBalAttempt.status, 403);
  } finally {
    resetRateLimitsForTests();
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
  }
});
