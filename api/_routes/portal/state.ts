import {
  BUYER_DEPOSIT_TIERS,
  DEFAULT_SHOP_BOT,
  DEFAULT_SYSTEM_CONFIG,
  DEPOSIT_TIERS,
  mapPermissionsFromDb,
  normalizeRole,
  roundMoney,
  type AccountPermissions
} from '../../_lib/portalConfig.js';
import { enforceRateLimit } from '../../_lib/rateLimit.js';
import { fetchSupplierBalance, loadSupplierSettings, stripSupplierMarginsForPublic } from '../../_lib/supplier.js';
import {
  decryptApiToken,
  getOriginFromRequest,
  jsonResponse,
  loadShopBotForUser,
  resolveSessionAccount,
  sbFetch,
  type DbAccountRow
} from '../../_lib/supabase.js';
import { buildPublicPortalPayload } from './public.js';

interface DbLicenseRow {
  id: string;
  license_key: string;
  product_id: string;
  product_name: string;
  plan_duration: string;
  creator_username: string;
  devices_used: number;
  devices_max: number;
  device_hwid: string;
  status: string;
  expires_at: string | null;
  created_at: string;
  is_paused: boolean;
  supplier_duration_id?: number | null;
  supplier_cost_usd?: number | string;
  client_price_usd?: number | string;
  profit_usd?: number | string;
  upstream_ref?: string;
}

interface DbActivityRow {
  id: string;
  title: string;
  event_type: string;
  product_name: string;
  details: string;
  actor_username: string;
  status: string;
  created_at: string;
}

interface DbDepositRow {
  id: string;
  payment_id: string;
  username: string;
  pay_usd: number | string;
  credit_usd: number | string;
  payable_inr: number | string;
  method: string;
  utr: string;
  status: string;
  created_at: string;
}

interface DbBuyerOrderRow {
  id: string;
  buyer_username?: string;
  buyer_email: string;
  product_name: string;
  plan_slot: string;
  duration_id?: number;
  amount_usd: number | string;
  supplier_cost_usd?: number | string;
  amount_inr: number | string;
  method: string;
  payment_ref?: string;
  status: string;
  license_key: string;
  created_at: string;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const reqUrl = new URL(request.url, 'https://localhost');
    let fresh = reqUrl.searchParams.get('fresh') === '1';
    if (fresh) {
      const freshGate = enforceRateLimit(request, {
        bucket: 'portal_state_fresh',
        limit: 10,
        windowMs: 60_000
      });
      if (freshGate.blockedResponse) {
        fresh = false;
      }
    }
    const origin = getOriginFromRequest(request);

    const [actor, pub] = await Promise.all([
      resolveSessionAccount(request),
      buildPublicPortalPayload(origin, fresh)
    ]);

    const { products, hydratedSystem, razorpaySettings, safeRazorpayPublic, publicBody } = pub;

    if (!actor) {
      return jsonResponse(publicBody);
    }

    // Strict Buyer Portal payload — isolated from seller/admin finances and wholesale data
    if (actor.role === 'buyer') {
      const canUseDeposits = actor.permissions.addBalance || actor.permissions.deposits;
      const encBuyer = encodeURIComponent(actor.username);

      const [buyerRows, buyerDepRows] = await Promise.all([
        sbFetch<DbBuyerOrderRow[]>(
          `/rest/v1/montage_buyer_orders?buyer_username=ilike.${encBuyer}&select=id,buyer_username,buyer_email,product_name,plan_slot,amount_usd,amount_inr,method,payment_ref,status,license_key,created_at&order=created_at.desc&limit=300`
        ),
        canUseDeposits
          ? sbFetch<DbDepositRow[]>(
              `/rest/v1/montage_deposits?username=ilike.${encBuyer}&select=id,payment_id,username,pay_usd,credit_usd,payable_inr,method,utr,status,created_at&order=created_at.desc&limit=100`
            )
          : Promise.resolve([])
      ]);

      const ownedKeys = (buyerRows ?? [])
        .filter((o) => o.status === 'COMPLETED' && o.license_key && o.license_key !== 'PENDING_REVIEW')
        .map((o) => o.license_key);

      const ownedLicenseRows =
        ownedKeys.length > 0
          ? await sbFetch<DbLicenseRow[]>(
              `/rest/v1/montage_licenses?license_key=in.(${ownedKeys.map((k) => `"${k.replace(/"/g, '')}"`).join(',')})&select=id,license_key,product_id,product_name,plan_duration,creator_username,devices_used,devices_max,device_hwid,status,expires_at,created_at,is_paused`
            )
          : [];

      const myOrders = (buyerRows ?? []).map((o) => ({
        id: o.id,
        buyerUsername: o.buyer_username || actor.username,
        buyerEmail: o.buyer_email,
        key: o.license_key,
        productName: o.product_name,
        planDuration: o.plan_slot,
        amountUsd: roundMoney(Number(o.amount_usd) || 0),
        amountInr: roundMoney(Number(o.amount_inr) || 0),
        method: o.method,
        paymentRef: o.payment_ref || '',
        ...(o.status === 'PENDING' && o.payment_ref?.startsWith('order_') ? { razorpayOrderId: o.payment_ref } : {}),
        status: o.status as 'PENDING' | 'COMPLETED' | 'REJECTED',
        createdAt: o.created_at
      }));

      const myDeposits = (buyerDepRows ?? []).map((d) => ({
        id: d.id,
        paymentId: d.payment_id,
        username: d.username,
        payUsd: roundMoney(Number(d.pay_usd) || 0),
        creditUsd: roundMoney(Number(d.credit_usd) || 0),
        payableInr: roundMoney(Number(d.payable_inr) || 0),
        method: d.method,
        utr: d.utr,
        ...(d.status === 'PENDING' && d.utr?.startsWith('order_') ? { razorpayOrderId: d.utr } : {}),
        status: d.status as 'PENDING' | 'COMPLETED' | 'REJECTED',
        createdAt: d.created_at
      }));

      const myKeys = (ownedLicenseRows ?? []).map((lic) => ({
        id: lic.id,
        key: lic.license_key,
        productName: lic.product_name,
        planDuration: lic.plan_duration,
        creatorUsername: 'storefront',
        devicesUsed: Number(lic.devices_used) || 0,
        devicesMax: Number(lic.devices_max) || 1,
        deviceHwid: lic.device_hwid ?? '',
        status: (lic.status === 'BANNED' ? 'BANNED' : lic.is_paused ? 'PAUSED' : lic.status) as
          | 'WAITING'
          | 'ACTIVE'
          | 'PAUSED'
          | 'EXPIRED'
          | 'BANNED',
        expiresAt: lic.expires_at ?? null,
        createdAt: lic.created_at
      }));

      const visibleBuyerProducts = stripSupplierMarginsForPublic(
        products.filter(
          (p) =>
            p.status !== 'INACTIVE' &&
            (actor.allowedProducts.length === 0 || actor.allowedProducts.includes(p.id))
        )
      );

      return jsonResponse({
        user: {
          id: actor.id,
          username: actor.username,
          email: actor.email,
          role: actor.role,
          balanceUsd: actor.balanceUsd,
          uplink: actor.uplink,
          status: actor.status,
          permissions: actor.permissions,
          discountPercent: actor.discountPercent,
          allowedProducts: actor.allowedProducts,
          apiKey: ''
        },
        roleView: 'buyer',
        needsOwnerSetup: false,
        products: visibleBuyerProducts,
        keys: myKeys,
        activities: [],
        deposits: myDeposits,
        accounts: [],
        buyerOrders: myOrders,
        shopBot: { ...DEFAULT_SHOP_BOT },
        system: hydratedSystem,
        razorpay: safeRazorpayPublic,
        depositTiers: BUYER_DEPOSIT_TIERS
      });
    }

    const isOwner = actor.role === 'owner';
    const encActor = encodeURIComponent(actor.username);

    const [allAccounts, allLicenses, allActivities, allDeposits, allOrders, shopBot, ownKeyRow, supplierSettings, supplierBalance] =
      await Promise.all([
        isOwner
          ? sbFetch<DbAccountRow[]>(
              '/rest/v1/montage_accounts?select=id,username,email,role,balance_usd,uplink,status,permissions,discount_percent,allowed_products,created_at&order=created_at.desc&limit=250'
            )
          : actor.permissions.subResellers
            ? sbFetch<DbAccountRow[]>(
                `/rest/v1/montage_accounts?uplink=ilike.${encActor}&select=id,username,email,role,balance_usd,uplink,status,permissions,discount_percent,allowed_products,created_at&order=created_at.desc&limit=100`
              )
            : Promise.resolve([]),
        isOwner
          ? sbFetch<DbLicenseRow[]>(
              '/rest/v1/montage_licenses?select=id,license_key,product_id,product_name,plan_duration,creator_username,devices_used,devices_max,device_hwid,status,expires_at,created_at,is_paused,supplier_duration_id,supplier_cost_usd,client_price_usd,profit_usd,upstream_ref&order=created_at.desc&limit=250'
            )
          : actor.permissions.keyHistory
            ? sbFetch<DbLicenseRow[]>(
                `/rest/v1/montage_licenses?creator_username=ilike.${encActor}&select=id,license_key,product_id,product_name,plan_duration,creator_username,devices_used,devices_max,device_hwid,status,expires_at,created_at,is_paused&order=created_at.desc&limit=200`
              )
            : Promise.resolve([]),
        isOwner
          ? sbFetch<DbActivityRow[]>(
              '/rest/v1/montage_activities?select=id,title,event_type,product_name,details,actor_username,status,created_at&order=created_at.desc&limit=120'
            )
          : actor.permissions.transactions
            ? sbFetch<DbActivityRow[]>(
                `/rest/v1/montage_activities?actor_username=ilike.${encActor}&select=id,title,event_type,product_name,details,actor_username,status,created_at&order=created_at.desc&limit=100`
              )
            : Promise.resolve([]),
        isOwner
          ? sbFetch<DbDepositRow[]>(
              '/rest/v1/montage_deposits?select=id,payment_id,username,pay_usd,credit_usd,payable_inr,method,utr,status,created_at&order=created_at.desc&limit=120'
            )
          : actor.permissions.deposits || actor.permissions.addBalance
            ? sbFetch<DbDepositRow[]>(
                `/rest/v1/montage_deposits?username=ilike.${encActor}&select=id,payment_id,username,pay_usd,credit_usd,payable_inr,method,utr,status,created_at&order=created_at.desc&limit=100`
              )
            : Promise.resolve([]),
        isOwner
          ? sbFetch<DbBuyerOrderRow[]>(
              '/rest/v1/montage_buyer_orders?select=id,buyer_username,buyer_email,product_name,plan_slot,duration_id,amount_usd,supplier_cost_usd,amount_inr,method,payment_ref,status,license_key,created_at&order=created_at.desc&limit=120'
            )
          : Promise.resolve([]),
        isOwner || actor.permissions.telegramBot
          ? loadShopBotForUser(actor.username)
          : Promise.resolve({ ...DEFAULT_SHOP_BOT }),
        isOwner || actor.permissions.apiAccess
          ? sbFetch<{ api_key_enc?: string }[]>(
              `/rest/v1/montage_accounts?id=eq.${encodeURIComponent(actor.id)}&select=api_key_enc&limit=1`
            )
          : Promise.resolve([]),
        isOwner ? loadSupplierSettings(fresh) : Promise.resolve(null),
        isOwner
          ? (() => {
              let timer: ReturnType<typeof setTimeout> | null = null;
              const balPromise = fetchSupplierBalance(fresh).catch((balErr) => {
                console.warn('Supplier balance check failed:', balErr instanceof Error ? balErr.message : balErr);
                return null;
              });
              const timeoutPromise = new Promise<null>((resolve) => {
                timer = setTimeout(() => resolve(null), 1800);
                if (typeof (timer as { unref?: () => void }).unref === 'function') {
                  (timer as { unref: () => void }).unref();
                }
              });
              return Promise.race([balPromise, timeoutPromise]).finally(() => {
                if (timer) clearTimeout(timer);
              });
            })()
          : Promise.resolve(null)
      ]);

    const visibleAccounts =
      isOwner || actor.permissions.subResellers
        ? allAccounts
            .filter((a) => {
              if (a.username.toLowerCase() === actor.username.toLowerCase()) return false;
              if (isOwner) return true;
              return (a.uplink || '').trim().toLowerCase() === actor.username.toLowerCase();
            })
            .map((a) => {
              const accRole = normalizeRole(a.role);
              return {
                id: a.id,
                username: a.username,
                email: a.email ?? '',
                role: accRole,
                balanceUsd: roundMoney(Number(a.balance_usd) || 0),
                uplink: a.uplink || 'system',
                status: (String(a.status || 'ACTIVE').toUpperCase() === 'BANNED' ? 'BANNED' : 'ACTIVE') as
                  | 'ACTIVE'
                  | 'BANNED',
                permissions: mapPermissionsFromDb(a.permissions, accRole) as AccountPermissions,
                discountPercent: roundMoney(Number(a.discount_percent) || 0),
                allowedProducts: Array.isArray(a.allowed_products)
                  ? a.allowed_products.map((v) => String(v).trim()).filter(Boolean)
                  : [],
                createdAt: a.created_at
              };
            })
        : [];

    const visibleKeys =
      isOwner || actor.permissions.keyHistory
        ? allLicenses
            .filter((lic) => {
              if (isOwner) return true;
              const creator = (lic.creator_username || '').trim().toLowerCase();
              return creator === actor.username.toLowerCase();
            })
            .map((lic) => ({
              id: lic.id,
              key: lic.license_key,
              productName: lic.product_name,
              planDuration: lic.plan_duration,
              creatorUsername: lic.creator_username,
              devicesUsed: Number(lic.devices_used) || 0,
              devicesMax: Number(lic.devices_max) || 1,
              deviceHwid: lic.device_hwid ?? '',
              status: (lic.status === 'BANNED' ? 'BANNED' : lic.is_paused ? 'PAUSED' : lic.status) as
                | 'WAITING'
                | 'ACTIVE'
                | 'PAUSED'
                | 'EXPIRED'
                | 'BANNED',
              expiresAt: lic.expires_at ?? null,
              createdAt: lic.created_at,
              ...(isOwner
                ? {
                    supplierCostUsd: roundMoney(Number(lic.supplier_cost_usd) || 0),
                    clientPriceUsd: roundMoney(Number(lic.client_price_usd) || 0),
                    profitUsd: roundMoney(Number(lic.profit_usd) || 0),
                    upstreamRef: lic.upstream_ref || ''
                  }
                : {})
            }))
        : [];

    const visibleActivities =
      isOwner || actor.permissions.transactions
        ? allActivities
            .filter((act) => {
              if (isOwner) return true;
              const who = (act.actor_username || '').trim().toLowerCase();
              return who === actor.username.toLowerCase();
            })
            .map((act) => ({
              id: act.id,
              title: act.title,
              eventType: act.event_type,
              productName: act.product_name ?? '',
              details: act.details ?? '',
              actorUsername: act.actor_username ?? '',
              status: act.status,
              createdAt: act.created_at
            }))
        : [];

    const visibleDeposits =
      isOwner || actor.permissions.deposits || actor.permissions.addBalance
        ? allDeposits
            .filter((d) => {
              if (isOwner) return true;
              const who = (d.username || '').trim().toLowerCase();
              return who === actor.username.toLowerCase();
            })
            .map((d) => ({
              id: d.id,
              paymentId: d.payment_id,
              username: d.username,
              payUsd: roundMoney(Number(d.pay_usd) || 0),
              creditUsd: roundMoney(Number(d.credit_usd) || 0),
              payableInr: roundMoney(Number(d.payable_inr) || 0),
              method: d.method,
              utr: d.utr,
              ...(d.status === 'PENDING' && d.utr?.startsWith('order_') ? { razorpayOrderId: d.utr } : {}),
              status: d.status as 'PENDING' | 'COMPLETED' | 'REJECTED',
              createdAt: d.created_at
            }))
        : [];

    const buyerOrders = (allOrders ?? []).map((o) => ({
      id: o.id,
      buyerUsername: o.buyer_username || '',
      buyerEmail: o.buyer_email,
      key: o.license_key,
      productName: o.product_name,
      planDuration: o.plan_slot,
      durationId: o.duration_id ?? 0,
      amountUsd: roundMoney(Number(o.amount_usd) || 0),
      supplierCostUsd: roundMoney(Number(o.supplier_cost_usd) || 0),
      amountInr: roundMoney(Number(o.amount_inr) || 0),
      method: o.method,
      paymentRef: o.payment_ref || '',
      ...(o.status === 'PENDING' && o.payment_ref?.startsWith('order_') ? { razorpayOrderId: o.payment_ref } : {}),
      status: o.status as 'PENDING' | 'COMPLETED' | 'REJECTED',
      createdAt: o.created_at
    }));

    const encryptedKey = Array.isArray(ownKeyRow) ? ownKeyRow[0]?.api_key_enc || '' : '';
    const apiKey = encryptedKey ? decryptApiToken(encryptedKey) : '';

    const visibleProducts = isOwner
      ? products
      : stripSupplierMarginsForPublic(
          products.filter(
            (p) =>
              p.status !== 'INACTIVE' &&
              (actor.allowedProducts.length === 0 || actor.allowedProducts.includes(p.id))
          )
        );

    const financeSummary = isOwner
      ? {
          totalRevenueUsd: roundMoney(visibleKeys.reduce((acc, k) => acc + (k.clientPriceUsd ?? 0), 0)),
          totalSupplierCostUsd: roundMoney(visibleKeys.reduce((acc, k) => acc + (k.supplierCostUsd ?? 0), 0)),
          netProfitUsd: roundMoney(visibleKeys.reduce((acc, k) => acc + (k.profitUsd ?? 0), 0)),
          mintedKeysCount: visibleKeys.length
        }
      : undefined;

    const supplierPublic =
      isOwner && supplierSettings
        ? supplierSettings.publicConfig
        : undefined;

    const razorpayPublic = isOwner ? razorpaySettings.publicConfig : safeRazorpayPublic;

    return jsonResponse({
      user: {
        id: actor.id,
        username: actor.username,
        email: actor.email,
        role: actor.role,
        balanceUsd: actor.balanceUsd,
        uplink: actor.uplink,
        status: actor.status,
        permissions: actor.permissions,
        discountPercent: actor.discountPercent,
        allowedProducts: actor.allowedProducts,
        apiKey
      },
      roleView: actor.role,
      needsOwnerSetup: false,
      products: visibleProducts,
      keys: visibleKeys,
      activities: visibleActivities,
      deposits: visibleDeposits,
      accounts: visibleAccounts,
      buyerOrders,
      shopBot,
      system: hydratedSystem,
      razorpay: razorpayPublic,
      ...(supplierPublic ? { supplier: supplierPublic } : {}),
      ...(supplierBalance ? { supplierBalance } : {}),
      ...(financeSummary ? { financeSummary } : {}),
      depositTiers: DEPOSIT_TIERS
    });
  } catch (err) {
    console.error('GET /api/portal/state failed:', err);
    return jsonResponse(
      {
        user: null,
        roleView: 'buyer',
        needsOwnerSetup: false,
        products: [],
        keys: [],
        activities: [],
        deposits: [],
        accounts: [],
        buyerOrders: [],
        shopBot: { ...DEFAULT_SHOP_BOT },
        system: { ...DEFAULT_SYSTEM_CONFIG },
        depositTiers: DEPOSIT_TIERS,
        error: err instanceof Error ? err.message : 'Failed to load portal state'
      },
      500
    );
  }
}
