import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeDepositAmounts,
  DEFAULT_SELLER_PERMISSIONS,
  DEPOSIT_TIERS,
  mapPermissionsFromDb,
  mapPermissionsToDb,
  mergeCatalogProducts,
  resolveTierForDeposit,
  sanitizePrefix
} from '../.api-dist/_lib/portalConfig.js';
import {
  formatLicenseKey,
  hashToken,
  isInDownline,
  timingSafeEqualHex
} from '../.api-dist/_lib/supabase.js';
import { POST as loginPost } from '../.api-dist/auth/login.js';
import { POST as keyActionPost } from '../.api-dist/keys/action.js';
import { POST as v1GeneratePost } from '../.api-dist/v1/generate_key.js';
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
    const val = line.slice(idx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

test('deposit tier resolution and +200% INR calculation', () => {
  const tier1 = resolveTierForDeposit({ id: 'tier-1', payUsd: 1, creditUsd: 999999 });
  assert.ok(tier1);
  assert.equal(tier1.creditUsd, 3);
  assert.deepEqual(computeDepositAmounts(tier1, 90), { payableInr: 90, creditInr: 270 });

  const tier25 = DEPOSIT_TIERS.find((t) => t.id === 'tier-25');
  assert.ok(tier25);
  assert.deepEqual(computeDepositAmounts(tier25, 90), { payableInr: 2250, creditInr: 6930 });

  assert.equal(resolveTierForDeposit({ id: 'invalid', payUsd: 999 }), null);
});

test('permissions mapping preserves extra database flags and enforces owner full rights', () => {
  const mapped = mapPermissionsToDb(
    { ...DEFAULT_SELLER_PERMISSIONS, deviceReset: true, subResellers: false },
    { allow_ff_max: true, max_devices_override: 5 }
  );
  assert.equal(mapped.allow_ff_max, true);
  assert.equal(mapped.max_devices_override, 5);
  assert.equal(mapped.device_reset, true);
  assert.equal(mapped.sub_resellers, false);

  const ownerPerms = mapPermissionsFromDb({ generate_key: false }, 'owner', 'ryzen');
  assert.equal(ownerPerms.generateKeys, true);
  assert.equal(ownerPerms.apiAccess, true);
});

test('sanitizePrefix blocks reserved owner/master tokens and formats secure keys', () => {
  assert.equal(sanitizePrefix('MASTER99'), 'MONTAGE');
  assert.equal(sanitizePrefix('owner!'), 'MONTAGE');
  assert.equal(sanitizePrefix('mc-pro_01'), 'MCPRO01');

  const key = formatLicenseKey('montage');
  assert.match(key, /^MONTAGE-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}$/);
});

test('token hashing and downline isolation checks', () => {
  const h1 = hashToken('MC_LIVE_abc');
  const h2 = hashToken('MC_LIVE_abc');
  const h3 = hashToken('MC_LIVE_xyz');
  assert.equal(timingSafeEqualHex(h1, h2), true);
  assert.equal(timingSafeEqualHex(h1, h3), false);

  const accounts = [
    { id: '1', username: 'debajoyti', email: null, role: 'owner', balance: 0, uplink: null, status: 'ACTIVE', permissions: {}, expires_at: null },
    { id: '2', username: 'adminA', email: null, role: 'admin', balance: 0, uplink: 'debajoyti', status: 'ACTIVE', permissions: {}, expires_at: null },
    { id: '3', username: 'sellerA1', email: null, role: 'reseller', balance: 0, uplink: 'adminA', status: 'ACTIVE', permissions: {}, expires_at: null },
    { id: '4', username: 'sellerB1', email: null, role: 'reseller', balance: 0, uplink: 'debajoyti', status: 'ACTIVE', permissions: {}, expires_at: null }
  ];

  assert.equal(isInDownline(accounts, 'adminA', 'sellerA1', false), true);
  assert.equal(isInDownline(accounts, 'adminA', 'sellerB1', false), false);
  assert.equal(isInDownline(accounts, 'adminA', 'debajoyti', false), false);
  assert.equal(isInDownline(accounts, 'debajoyti', 'sellerB1', false), true);
});

test('mergeCatalogProducts merges registered_apps with custom entries safely', () => {
  const merged = mergeCatalogProducts({
    registeredApps: [
      { id: 'ff_max', name: 'Free Fire MAX', platform: 'Android Mobile', version: '2.5.0', status: 'ACTIVE', secret: 'hidden' }
    ],
    latestApkUrl: 'https://example.com/client.apk',
    customProducts: []
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, 'Free Fire MAX');
  assert.equal(merged[0].downloadUrl, 'https://example.com/client.apk');
  assert.equal('secret' in (merged[0]), false);
});

test('HTTP handler authentication and validation boundaries', async () => {
  const r1 = await v1GeneratePost(new Request('https://montage.test/api/v1/generate_key', { method: 'POST', body: '{}' }));
  assert.equal(r1.status, 401);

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

test('GET /api/portal/state live Supabase bootstrap exposes catalog without secrets', async (t) => {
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
  assert.ok(body.products.length >= 1);
  assert.deepEqual(body.buyerOrders, []);
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes('ff_max_sec_'), false);
  assert.equal(serialized.includes('sb_secret_'), false);
});
