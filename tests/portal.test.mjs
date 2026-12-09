import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUYER_DEPOSIT_TIERS,
  computeDepositAmounts,
  DEFAULT_BUYER_PERMISSIONS,
  DEFAULT_SELLER_PERMISSIONS,
  DEPOSIT_TIERS,
  isValidUpiVpa,
  mapPermissionsFromDb,
  normalizeProductVariants,
  resolveTierForDeposit,
  sanitizeBuyerPermissions,
  sanitizePermissions,
  sanitizePrefix
} from '../.api-dist/_lib/portalConfig.js';
import {
  formatLicenseKey,
  hashToken,
  isInDownline,
  mintLicenseKeys,
  timingSafeEqualStr
} from '../.api-dist/_lib/supabase.js';
import { fetchSupplierCatalog } from '../.api-dist/_lib/supplier.js';
import { GET as routerGet, POST as routerPost } from '../.api-dist/router.js';
import { POST as v1GeneratePost } from '../.api-dist/v1/generate_key.js';
import { POST as v1VerifyPost } from '../.api-dist/v1/verify_key.js';
import { GET as stateGet } from '../.api-dist/_routes/portal/state.js';

function restoreEnv(key, prev) {
  if (prev === undefined) delete process.env[key];
  else process.env[key] = prev;
}

function loadEnvLocalIfPresent() {
  const envPath = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return false;
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const rawVal = line.slice(idx + 1).trim();
    const val = rawVal.replace(/^(['"])(.*)\1$/, '$2');
    if (!process.env[key]) process.env[key] = val;
  }
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

test('deposit tier resolution and USD/INR conversion math', () => {
  const tier1 = resolveTierForDeposit({ id: 'tier-1', payUsd: 1, creditUsd: 999999 });
  assert.ok(tier1);
  assert.equal(tier1.creditUsd, 3);
  assert.deepEqual(computeDepositAmounts(tier1, 90), { payUsd: 1, creditUsd: 3, payableInr: 90 });

  const tier25 = DEPOSIT_TIERS.find((t) => t.id === 'tier-25');
  assert.ok(tier25);
  assert.deepEqual(computeDepositAmounts(tier25, 90), { payUsd: 25, creditUsd: 77, payableInr: 2250 });

  assert.equal(resolveTierForDeposit({ id: 'invalid', payUsd: 999 }), null);
});

test('permissions mapping enforces full owner access and preserves seller toggles', () => {
  const sanitized = sanitizePermissions({ ...DEFAULT_SELLER_PERMISSIONS, deviceReset: true, subResellers: false });
  assert.equal(sanitized.deviceReset, true);
  assert.equal(sanitized.subResellers, false);

  const mappedOwner = mapPermissionsFromDb({ generateKeys: false }, 'owner');
  assert.equal(mappedOwner.generateKeys, true);
  assert.equal(mappedOwner.apiAccess, true);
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

test('YouPI-PG webhook verifies HMAC-SHA256 signature and only fulfills RECONCILED orders', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevSec = process.env.YOUPI_WEBHOOK_SECRET;
  const prevSupUrl = process.env.SUPPLIER_API_URL;
  const prevSupTok = process.env.SUPPLIER_API_TOKEN;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  process.env.YOUPI_WEBHOOK_SECRET = 'whsec_test_montage_123';
  process.env.SUPPLIER_API_URL = 'https://mock-supplier.example/api/v1';
  process.env.SUPPLIER_API_TOKEN = 'mock-sup-tok';

  let reviewCalledWithKey = '';
  let supplierMintCount = 0;
  let reviewAttemptCount = 0;
  let orderCompleted = false;
  const processedDeliveries = new Set();
  const idemStore = new Map();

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
    if (url.includes('/rest/v1/montage_buyer_orders?id=eq.MC_ORD_Y1&select=')) {
      return new Response(
        JSON.stringify([
          {
            id: 'MC_ORD_Y1',
            product_id: 'sup-100001-alpha',
            product_name: 'Alpha Regedit iOS',
            plan_slot: 'WRONG_REASSIGNED_SLOT',
            duration_id: 65,
            supplier_cost_usd: 0.3,
            status: orderCompleted ? 'COMPLETED' : 'PENDING',
            license_key: orderCompleted ? reviewCalledWithKey : 'PENDING_REVIEW',
            youpi_payment_id: 'yp-1'
          }
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/rest/v1/montage_buyer_orders?id=eq.MC_ORD_Y1')) {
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
      return new Response(JSON.stringify({ ok: true, keys: ['YOUPI-FULFILLED-KEY-88'] }), { status: 200 });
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
    const rawObserved = JSON.stringify({
      event: 'OBSERVED_SUCCESS',
      deliveryId: 'deliv-1',
      paymentId: 'yp-1',
      orderId: 'MC_ORD_Y1',
      settlementState: 'NOT_RECONCILED',
      utr: '429188271625'
    });

    const badSigRes = await routerPost(
      new Request('https://montage.test/api/router?route=payments/youpi-webhook', {
        method: 'POST',
        headers: { 'X-Gateway-Signature': 'sha256=' + '0'.repeat(64) },
        body: rawObserved
      })
    );
    assert.equal(badSigRes.status, 401);

    const obsTs = String(Date.now());
    const obsSigV2 = crypto.createHmac('sha256', 'whsec_test_montage_123').update(`${obsTs}.${rawObserved}`).digest('hex');
    const obsRes = await routerPost(
      new Request('https://montage.test/api/router?route=payments/youpi-webhook', {
        method: 'POST',
        headers: {
          'X-Gateway-Event': 'OBSERVED_SUCCESS',
          'X-Gateway-Timestamp': obsTs,
          'X-Gateway-Signature-V2': `sha256=${obsSigV2}`
        },
        body: rawObserved
      })
    );
    assert.equal(obsRes.status, 200);
    const obsBody = await obsRes.json();
    assert.equal(obsBody.fulfilled, false);
    assert.equal(reviewCalledWithKey, '');

    const rawReconciled = JSON.stringify({
      event: 'RECONCILED',
      deliveryId: 'deliv-2',
      paymentId: 'yp-1',
      orderId: 'MC_ORD_Y1',
      settlementState: 'RECONCILED',
      utr: '429188271625'
    });
    const recTs = String(Date.now());
    const recSigV2 = crypto.createHmac('sha256', 'whsec_test_montage_123').update(`${recTs}.${rawReconciled}`).digest('hex');
    const recRes1 = await routerPost(
      new Request('https://montage.test/api/router?route=payments/youpi-webhook', {
        method: 'POST',
        headers: {
          'X-Gateway-Event': 'RECONCILED',
          'X-Gateway-Timestamp': recTs,
          'X-Gateway-Signature-V2': `sha256=${recSigV2}`
        },
        body: rawReconciled
      })
    );
    assert.equal(recRes1.status, 200);
    const recBody1 = await recRes1.json();
    assert.equal(recBody1.fulfilled, false);
    assert.equal(supplierMintCount, 1);

    // Retry same delivery after failed DB commit: must complete via cached key WITHOUT minting a second supplier key
    const recRes2 = await routerPost(
      new Request('https://montage.test/api/router?route=payments/youpi-webhook', {
        method: 'POST',
        headers: {
          'X-Gateway-Event': 'RECONCILED',
          'X-Gateway-Timestamp': recTs,
          'X-Gateway-Signature-V2': `sha256=${recSigV2}`
        },
        body: rawReconciled
      })
    );
    assert.equal(recRes2.status, 200);
    const recBody2 = await recRes2.json();
    assert.equal(recBody2.fulfilled, true);
    assert.equal(reviewCalledWithKey, 'YOUPI-FULFILLED-KEY-88');
    assert.equal(supplierMintCount, 1);

    const dupRes = await routerPost(
      new Request('https://montage.test/api/router?route=payments/youpi-webhook', {
        method: 'POST',
        headers: {
          'X-Gateway-Event': 'RECONCILED',
          'X-Gateway-Timestamp': recTs,
          'X-Gateway-Signature-V2': `sha256=${recSigV2}`
        },
        body: rawReconciled
      })
    );
    assert.equal(dupRes.status, 200);
    const dupBody = await dupRes.json();
    assert.equal(dupBody.deduplicated, true);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
    restoreEnv('YOUPI_WEBHOOK_SECRET', prevSec);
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
  assert.ok(isValidUpiVpa(body.system.upiId));
  assert.equal(body.system.upiId, '8170859653-2@ybl');
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes('sb_secret_'), false);
  assert.equal(serialized.includes('VSD_'), false);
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

test('UPI VPA validation rejects malformed handles and buyer/deposit UTR check blocks cross-table replay', async () => {
  assert.equal(isValidUpiVpa('8170859653-2@ybl'), true);
  assert.equal(isValidUpiVpa('not-a-upi'), false);
  assert.equal(isValidUpiVpa('a@b'), false);

  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';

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
            variants: [{ id: 'd-1', slot: '1 Day', days: 1, priceUsd: 0.3, supplierPriceUsd: 0.15, durationId: 5, stock: 10 }]
          }
        ]),
        { status: 200 }
      );
    }
    if (u.includes('montage_config')) {
      return new Response(
        JSON.stringify([
          { key: 'system_settings', value: { upiId: '8170859653-2@ybl', usdtToInrRate: 90 } }
        ]),
        { status: 200 }
      );
    }
    if (u.includes('montage_buyer_orders')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (u.includes('montage_deposits')) {
      // Already claimed as a reseller deposit UTR -> buyer replay must fail 409!
      return new Response(JSON.stringify([{ id: 'dep-existing-1' }]), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  try {
    const replayRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-session-token' },
        body: JSON.stringify({
          action: 'order',
          productId: 'prod-1',
          planSlot: '1 Day',
          buyerEmail: 'buyer@example.com',
          method: 'UPI',
          paymentRef: '432910492817'
        })
      })
    );
    assert.equal(replayRes.status, 409);
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
  }
});

test('GET /api/portal/public returns edge-cacheable public showcase payload with zero private data', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';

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
          { key: 'system_settings', value: { upiId: '8170859653-2@ybl', usdtToInrRate: 90 } }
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
    assert.equal(body.system.upiId, '8170859653-2@ybl');
  } finally {
    globalThis.fetch = prevFetch;
    restoreEnv('SUPABASE_URL', prevUrl);
    restoreEnv('SUPABASE_SECRET_KEY', prevKey);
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

  // Buyers cannot resolve reseller +200% bonus tiers, only 1:1 BUYER_DEPOSIT_TIERS
  assert.equal(resolveTierForDeposit({ id: 'tier-1', payUsd: 1, creditUsd: 3 }, 'buyer'), null);
  const buyerTier5 = resolveTierForDeposit({ id: 'buyer-tier-5', payUsd: 5, creditUsd: 999 }, 'buyer');
  assert.ok(buyerTier5);
  assert.equal(BUYER_DEPOSIT_TIERS.length, 6);
  assert.equal(buyerTier5.payUsd, 5);
  assert.equal(buyerTier5.creditUsd, 5);
});

test('Buyer credit deposits, WALLET instant key checkout, and permission enforcement', async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SECRET_KEY;
  const prevSupUrl = process.env.SUPPLIER_API_URL;
  const prevSupTok = process.env.SUPPLIER_API_TOKEN;

  process.env.SUPABASE_URL = 'https://mock-sb.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'mock-secret-key-value';
  process.env.SUPPLIER_API_URL = 'https://mock-supplier.example/api/v1';
  process.env.SUPPLIER_API_TOKEN = 'mock-sup-tok';

  let buyerBalance = 10;
  let buyerPermissions = { ...DEFAULT_BUYER_PERMISSIONS, _configured: true };
  let buyerDiscount = 20;
  let insertedDeposit = null;
  let insertedOrder = null;
  let supplierCalls = 0;

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;

    if (url.includes('/rest/v1/montage_sessions')) {
      return new Response(
        JSON.stringify([{ account_id: 'buyer-wallet-1', expires_at: new Date(Date.now() + 3600000).toISOString() }]),
        { status: 200 }
      );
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
    if (url.includes('/rest/v1/montage_buyer_orders?payment_ref=') || url.includes('/rest/v1/montage_deposits?utr=')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes('/rest/v1/montage_deposits') && init?.method === 'POST') {
      insertedDeposit = body;
      return new Response('', { status: 201 });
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
    if (url.includes('/rest/v1/montage_buyer_orders') && init?.method === 'POST') {
      insertedOrder = body;
      return new Response('', { status: 201 });
    }
    if (url.includes('/rest/v1/montage_activities') && init?.method === 'POST') {
      return new Response('', { status: 201 });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    // 1. Buyer credit deposit rejects reseller bonus tier
    const badTierRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-tok' },
        body: JSON.stringify({
          action: 'deposit',
          tier: { id: 'tier-1', payUsd: 1, creditUsd: 3 },
          method: 'UPI',
          utr: '439182736455'
        })
      })
    );
    assert.equal(badTierRes.status, 400);

    // 2. Buyer credit deposit accepts 1:1 BUYER_DEPOSIT_TIERS
    const goodDepRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-tok' },
        body: JSON.stringify({
          action: 'deposit',
          tier: { id: 'buyer-tier-5', payUsd: 5, creditUsd: 99 },
          method: 'UPI',
          utr: '439182736455'
        })
      })
    );
    assert.equal(goodDepRes.status, 200);
    assert.equal(insertedDeposit.pay_usd, 5);
    assert.equal(insertedDeposit.credit_usd, 5);
    assert.equal(insertedDeposit.status, 'PENDING');

    // 3. WALLET checkout mints key immediately and deducts discounted wallet cost ($5 * 0.8 = $4 -> remaining $6)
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

    // 4. Revoking buyer permissions blocks deposit & WALLET checkout with 403
    buyerPermissions = { ...DEFAULT_BUYER_PERMISSIONS, _configured: true, addBalance: false, deposits: false, generateKeys: false };
    const blockedDepRes = await routerPost(
      new Request('https://montage.test/api/router?route=buyer/public', {
        method: 'POST',
        headers: { Authorization: 'Bearer buyer-tok' },
        body: JSON.stringify({
          action: 'deposit',
          tier: { id: 'buyer-tier-1', payUsd: 1, creditUsd: 1 },
          method: 'UPI',
          utr: '439182736456'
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
    restoreEnv('SUPPLIER_API_URL', prevSupUrl);
    restoreEnv('SUPPLIER_API_TOKEN', prevSupTok);
  }
});
