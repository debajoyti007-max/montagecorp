import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeDepositAmounts,
  DEFAULT_SELLER_PERMISSIONS,
  DEPOSIT_TIERS,
  mapPermissionsFromDb,
  normalizeProductVariants,
  resolveTierForDeposit,
  sanitizePermissions,
  sanitizePrefix
} from '../.api-dist/_lib/portalConfig.js';
import {
  formatLicenseKey,
  hashToken,
  isInDownline,
  timingSafeEqualStr
} from '../.api-dist/_lib/supabase.js';
import { POST as loginPost } from '../.api-dist/auth/login.js';
import { POST as setupOwnerPost } from '../.api-dist/auth/setup-owner.js';
import { POST as keyActionPost } from '../.api-dist/keys/action.js';
import { POST as v1GeneratePost } from '../.api-dist/v1/generate_key.js';
import { POST as v1VerifyPost } from '../.api-dist/v1/verify_key.js';
import { POST as adminActionPost } from '../.api-dist/admin/action.js';
import { POST as buyerPublicPost } from '../.api-dist/buyer/public.js';
import { GET as stateGet } from '../.api-dist/portal/state.js';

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

test('normalizeProductVariants formats USD labels consistently', () => {
  const variants = normalizeProductVariants([{ id: 'v0', slot: '1 Day', days: 1, priceUsd: 2 }]);
  assert.equal(variants.length, 1);
  assert.equal(variants[0].priceUsd, 2);
  assert.equal(variants[0].label, '1 Day — $2.00');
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

  const rVerify = await v1VerifyPost(new Request('https://montage.test/api/v1/verify_key', { method: 'POST', body: '{}' }));
  assert.equal(rVerify.status, 400);

  const rVerifyComma = await v1VerifyPost(
    new Request('https://montage.test/api/v1/verify_key', {
      method: 'POST',
      body: JSON.stringify({ key: 'MONTAGE-TEST', hwid: 'A,B' })
    })
  );
  assert.equal(rVerifyComma.status, 400);

  const rSetup = await setupOwnerPost(new Request('https://montage.test/api/auth/setup-owner', { method: 'POST', body: '{}' }));
  assert.equal(rSetup.status, 403);

  const r2 = await keyActionPost(
    new Request('https://montage.test/api/keys/action', {
      method: 'POST',
      body: JSON.stringify({ action: 'pause', licenseKey: 'MONTAGE-TEST' })
    })
  );
  assert.equal(r2.status, 401);

  const r3 = await adminActionPost(
    new Request('https://montage.test/api/admin/action', {
      method: 'POST',
      body: JSON.stringify({ type: 'save_system' })
    })
  );
  assert.equal(r3.status, 403);

  const r4 = await loginPost(
    new Request('https://montage.test/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'only-user' })
    })
  );
  assert.equal(r4.status, 400);

  const r5 = await buyerPublicPost(
    new Request('https://montage.test/api/buyer/public', {
      method: 'POST',
      body: JSON.stringify({ action: 'verify', licenseKey: '' })
    })
  );
  assert.equal(r5.status, 400);
});

test('GET /api/portal/state queries independent montage_* tables without GreenVest data', async (t) => {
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
  assert.ok(body.products.length >= 3);
  assert.equal(body.products.some((p) => p.name.includes('Free Fire')), false);
  assert.ok(body.products.some((p) => p.name === 'Montage Studio iOS'));
  assert.equal(body.products[0].variants[0].priceUsd, 2);
  assert.deepEqual(body.buyerOrders, []);
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes('sb_secret_'), false);
  assert.equal(serialized.includes('rymon_'), false);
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
