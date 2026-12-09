import {
  BUYER_DEPOSIT_TIERS,
  DEFAULT_SHOP_BOT,
  DEFAULT_SYSTEM_CONFIG,
  DEPOSIT_TIERS,
  mapPermissionsFromDb,
  roundMoney,
  type AccountPermissions
} from '../../_lib/portalConfig.js';
import { loadSupplierSettings, stripSupplierMarginsForPublic } from '../../_lib/supplier.js';
import {
  decryptApiToken,
  getOriginFromRequest,
  isInDownline,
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
  youpi_payment_id?: string;
  youpi_status?: string;
  settlement_state?: string;
  status: string;
  license_key: string;
  created_at: string;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const reqUrl = new URL(request.url, 'https://localhost');
    const fresh = reqUrl.searchParams.get('fresh') === '1';
    const origin = getOriginFromRequest(request);

    const [actor, pub] = await Promise.all([
      resolveSessionAccount(request),
      buildPublicPortalPayload(origin, fresh)
    ]);

    const { products, hydratedSystem, youpiSettings, safeYoupiPublic, publicBody } = pub;

    if (!actor) {
      return jsonResponse(publicBody);
    }

    // Strict Buyer Portal payload — isolated from seller/admin finances and wholesale data
    if (actor.role === 'buyer') {
      const canUseDeposits = actor.permissions.addBalance || actor.permissions.deposits;
      const encBuyer = encodeURIComponent(actor.username);

      const [buyerRows, buyerDepRows] = await Promise.all([
        sbFetch<DbBuyerOrderRow[]>(
          `/rest/v1/montage_buyer_orders?buyer_username=ilike.${encBuyer}&select=id,buyer_username,buyer_email,product_name,plan_slot,amount_usd,amount_inr,method,youpi_payment_id,youpi_status,settlement_state,status,license_key,created_at&order=created_at.desc&limit=300`
        ),
        canUseDeposits
          ? sbFetch<DbDepositRow[]>(
              `/rest/v1/montage_deposits?username=ilike.${encBuyer}&select=id,payment_id,username,pay_usd,credit_usd,payable_inr,method,utr,status,created_at&order=created_at.desc&limit=100`
            )
          : Promise.resolve([])
      ]);

      const pendingCheckoutKeys = [
        ...(buyerRows ?? [])
          .filter((o) => o.status === 'PENDING' && o.youpi_payment_id)
          .map((o) => `youpi_checkout:${o.id}`),
        ...(buyerDepRows ?? [])
          .filter((d) => d.status === 'PENDING' && d.payment_id.startsWith('MC_DEP_'))
          .map((d) => `youpi_checkout:${d.payment_id}`)
      ];

      const ownedKeys = (buyerRows ?? [])
        .filter((o) => o.status === 'COMPLETED' && o.license_key && o.license_key !== 'PENDING_REVIEW')
        .map((o) => o.license_key);

      const [ownedLicenseRows, checkoutLinkRows] = await Promise.all([
        ownedKeys.length > 0
          ? sbFetch<DbLicenseRow[]>(
              `/rest/v1/montage_licenses?license_key=in.(${ownedKeys.map((k) => `"${k.replace(/"/g, '')}"`).join(',')})&select=id,license_key,product_id,product_name,plan_duration,creator_username,devices_used,devices_max,device_hwid,status,expires_at,created_at,is_paused`
            )
          : Promise.resolve([]),
        pendingCheckoutKeys.length > 0
          ? sbFetch<{ idem_key: string; response_json?: { checkoutUrl?: string } }[]>(
              `/rest/v1/montage_idempotency?idem_key=in.(${pendingCheckoutKeys.map((k) => `"${k.replace(/"/g, '')}"`).join(',')})&select=idem_key,response_json`
            )
          : Promise.resolve([])
      ]);

      const checkoutUrlMap = new Map<string, string>();
      for (const row of checkoutLinkRows ?? []) {
        if (row.response_json?.checkoutUrl) {
          checkoutUrlMap.set(row.idem_key.replace(/^youpi_checkout:/, ''), row.response_json.checkoutUrl);
        }
      }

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
        youpiPaymentId: o.youpi_payment_id || '',
        youpiStatus: o.youpi_status || '',
        settlementState: o.settlement_state || '',
        ...(o.status === 'PENDING' && checkoutUrlMap.has(o.id) ? { checkoutUrl: checkoutUrlMap.get(o.id) } : {}),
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
        ...(d.status === 'PENDING' && checkoutUrlMap.has(d.payment_id)
          ? { checkoutUrl: checkoutUrlMap.get(d.payment_id) }
          : {}),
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
        youpi: safeYoupiPublic,
        depositTiers: BUYER_DEPOSIT_TIERS
      });
    }

    const isPrivileged = actor.role === 'owner' || actor.role === 'admin';
    const isOwner = actor.role === 'owner';
    const encActor = encodeURIComponent(actor.username);

    const [allAccounts, allLicenses, allActivities, allDeposits, allOrders, shopBot, ownKeyRow, supplierSettings] =
      await Promise.all([
        isPrivileged
          ? sbFetch<DbAccountRow[]>(
              '/rest/v1/montage_accounts?select=id,username,email,role,balance_usd,uplink,status,permissions,discount_percent,allowed_products,created_at&order=created_at.desc&limit=250'
            )
          : actor.permissions.subResellers
            ? sbFetch<DbAccountRow[]>(
                `/rest/v1/montage_accounts?uplink=ilike.${encActor}&select=id,username,email,role,balance_usd,uplink,status,permissions,discount_percent,allowed_products,created_at&order=created_at.desc&limit=100`
              )
            : Promise.resolve([]),
        isPrivileged
          ? sbFetch<DbLicenseRow[]>(
              '/rest/v1/montage_licenses?select=id,license_key,product_id,product_name,plan_duration,creator_username,devices_used,devices_max,device_hwid,status,expires_at,created_at,is_paused,supplier_duration_id,supplier_cost_usd,client_price_usd,profit_usd,upstream_ref&order=created_at.desc&limit=250'
            )
          : actor.permissions.keyHistory
            ? sbFetch<DbLicenseRow[]>(
                `/rest/v1/montage_licenses?creator_username=ilike.${encActor}&select=id,license_key,product_id,product_name,plan_duration,creator_username,devices_used,devices_max,device_hwid,status,expires_at,created_at,is_paused&order=created_at.desc&limit=200`
              )
            : Promise.resolve([]),
        isPrivileged
          ? sbFetch<DbActivityRow[]>(
              '/rest/v1/montage_activities?select=id,title,event_type,product_name,details,actor_username,status,created_at&order=created_at.desc&limit=120'
            )
          : actor.permissions.transactions
            ? sbFetch<DbActivityRow[]>(
                `/rest/v1/montage_activities?actor_username=ilike.${encActor}&select=id,title,event_type,product_name,details,actor_username,status,created_at&order=created_at.desc&limit=100`
              )
            : Promise.resolve([]),
        isPrivileged
          ? sbFetch<DbDepositRow[]>(
              '/rest/v1/montage_deposits?select=id,payment_id,username,pay_usd,credit_usd,payable_inr,method,utr,status,created_at&order=created_at.desc&limit=120'
            )
          : actor.permissions.deposits || actor.permissions.addBalance
            ? sbFetch<DbDepositRow[]>(
                `/rest/v1/montage_deposits?username=ilike.${encActor}&select=id,payment_id,username,pay_usd,credit_usd,payable_inr,method,utr,status,created_at&order=created_at.desc&limit=100`
              )
            : Promise.resolve([]),
        isPrivileged
          ? sbFetch<DbBuyerOrderRow[]>(
              '/rest/v1/montage_buyer_orders?select=id,buyer_username,buyer_email,product_name,plan_slot,duration_id,amount_usd,supplier_cost_usd,amount_inr,method,payment_ref,youpi_payment_id,youpi_status,settlement_state,status,license_key,created_at&order=created_at.desc&limit=120'
            )
          : Promise.resolve([]),
        isPrivileged || actor.permissions.telegramBot
          ? loadShopBotForUser(actor.username)
          : Promise.resolve({ ...DEFAULT_SHOP_BOT }),
        isPrivileged || actor.permissions.apiAccess
          ? sbFetch<{ api_key_enc?: string }[]>(
              `/rest/v1/montage_accounts?id=eq.${encodeURIComponent(actor.id)}&select=api_key_enc&limit=1`
            )
          : Promise.resolve([]),
        isPrivileged ? loadSupplierSettings(fresh) : Promise.resolve(null)
      ]);

    const visibleAccounts =
      isPrivileged || actor.permissions.subResellers
        ? allAccounts
            .filter((a) => {
              if (a.username.toLowerCase() === actor.username.toLowerCase()) return false;
              if (isOwner) return true;
              if (isPrivileged) {
                return a.role.toLowerCase() !== 'owner' && isInDownline(allAccounts, actor.username, a.username, false);
              }
              return (a.uplink || '').trim().toLowerCase() === actor.username.toLowerCase();
            })
            .map((a) => ({
              id: a.id,
              username: a.username,
              email: a.email ?? '',
              role: String(a.role || 'reseller').toLowerCase() as 'owner' | 'admin' | 'reseller' | 'buyer',
              balanceUsd: roundMoney(Number(a.balance_usd) || 0),
              uplink: a.uplink || 'system',
              status: (String(a.status || 'ACTIVE').toUpperCase() === 'BANNED' ? 'BANNED' : 'ACTIVE') as
                | 'ACTIVE'
                | 'BANNED',
              permissions: mapPermissionsFromDb(a.permissions, a.role) as AccountPermissions,
              discountPercent: roundMoney(Number(a.discount_percent) || 0),
              allowedProducts: Array.isArray(a.allowed_products)
                ? a.allowed_products.map((v) => String(v).trim()).filter(Boolean)
                : [],
              createdAt: a.created_at
            }))
        : [];

    const visibleKeys =
      isPrivileged || actor.permissions.keyHistory
        ? allLicenses
            .filter((lic) => {
              if (isOwner) return true;
              const creator = (lic.creator_username || '').trim().toLowerCase();
              if (isPrivileged) return isInDownline(allAccounts, actor.username, creator, true);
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
              ...(isPrivileged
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
      isPrivileged || actor.permissions.transactions
        ? allActivities
            .filter((act) => {
              if (isOwner) return true;
              const who = (act.actor_username || '').trim().toLowerCase();
              if (isPrivileged) return isInDownline(allAccounts, actor.username, who, true);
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

    const pendingDepositKeys = (allDeposits ?? [])
      .filter((d) => d.status === 'PENDING' && d.payment_id.startsWith('MC_DEP_'))
      .map((d) => `youpi_checkout:${d.payment_id}`);

    const depositCheckoutMap = new Map<string, string>();
    if (pendingDepositKeys.length > 0) {
      const depCheckoutRows = await sbFetch<{ idem_key: string; response_json?: { checkoutUrl?: string } }[]>(
        `/rest/v1/montage_idempotency?idem_key=in.(${pendingDepositKeys.map((k) => `"${k.replace(/"/g, '')}"`).join(',')})&select=idem_key,response_json`
      ).catch(() => []);
      for (const row of depCheckoutRows ?? []) {
        if (row.response_json?.checkoutUrl) {
          depositCheckoutMap.set(row.idem_key.replace(/^youpi_checkout:/, ''), row.response_json.checkoutUrl);
        }
      }
    }

    const visibleDeposits =
      isPrivileged || actor.permissions.deposits || actor.permissions.addBalance
        ? allDeposits
            .filter((d) => {
              if (isOwner) return true;
              const who = (d.username || '').trim().toLowerCase();
              if (actor.role === 'admin') return isInDownline(allAccounts, actor.username, who, true);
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
              ...(d.status === 'PENDING' && depositCheckoutMap.has(d.payment_id)
                ? { checkoutUrl: depositCheckoutMap.get(d.payment_id) }
                : {}),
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
      youpiPaymentId: o.youpi_payment_id || '',
      youpiStatus: o.youpi_status || '',
      settlementState: o.settlement_state || '',
      status: o.status as 'PENDING' | 'COMPLETED' | 'REJECTED',
      createdAt: o.created_at
    }));

    const encryptedKey = Array.isArray(ownKeyRow) ? ownKeyRow[0]?.api_key_enc || '' : '';
    const apiKey = encryptedKey ? decryptApiToken(encryptedKey) : '';

    const visibleProducts = isPrivileged
      ? products
      : stripSupplierMarginsForPublic(
          products.filter(
            (p) =>
              p.status !== 'INACTIVE' &&
              (actor.allowedProducts.length === 0 || actor.allowedProducts.includes(p.id))
          )
        );

    const financeSummary = isPrivileged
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
        : isPrivileged && supplierSettings
          ? {
              apiUrl: '',
              hasToken: supplierSettings.publicConfig.hasToken,
              maskedToken: '',
              defaultMarkupPercent: supplierSettings.publicConfig.defaultMarkupPercent,
              lastSyncedAt: supplierSettings.publicConfig.lastSyncedAt
            }
          : undefined;

    const youpiPublic = isOwner ? youpiSettings.publicConfig : safeYoupiPublic;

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
      youpi: youpiPublic,
      ...(supplierPublic ? { supplier: supplierPublic } : {}),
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
