import {
  DEFAULT_SHOP_BOT,
  DEPOSIT_TIERS,
  mapPermissionsFromDb,
  roundMoney,
  type AccountPermissions
} from '../_lib/portalConfig.ts';
import {
  getApiKeyForUser,
  getBuyerOrders,
  getOriginFromRequest,
  getShopBotForUser,
  isInDownline,
  isRootOwner,
  jsonResponse,
  loadPortalCatalogAndSettings,
  resolveSessionAccount,
  sbFetch,
  type DbAccountRow
} from '../_lib/supabase.ts';

interface DbLicenseRow {
  id: string;
  license_key: string;
  game: string;
  plan_duration: string;
  creator_username: string;
  devices_used: number;
  devices_max: number;
  device_hwid: string | null;
  status: string;
  expires_at: string | null;
  created_at: string;
  is_paused?: boolean;
}

interface DbActivityRow {
  id: string;
  title: string;
  event_type: string;
  game: string | null;
  details: string | null;
  actor_username: string | null;
  status: string;
  created_at: string;
}

interface DbPaymentRow {
  id: string;
  payment_id: string;
  order_id: string | null;
  username: string;
  amount: number | string;
  currency: string;
  status: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

function mapLicenseRow(row: DbLicenseRow) {
  const rawStatus = String(row.status || 'WAITING').toUpperCase();
  const status =
    rawStatus === 'BANNED'
      ? 'BANNED'
      : row.is_paused
        ? 'PAUSED'
        : rawStatus === 'ACTIVE' || rawStatus === 'WAITING' || rawStatus === 'PAUSED' || rawStatus === 'EXPIRED'
          ? rawStatus
          : 'WAITING';
  return {
    id: row.id,
    key: row.license_key,
    game: row.game,
    planDuration: row.plan_duration,
    creatorUsername: row.creator_username,
    devicesUsed: Number(row.devices_used) || 0,
    devicesMax: Number(row.devices_max) || 1,
    deviceHwid: row.device_hwid ?? '',
    status,
    expiresAt: row.expires_at ?? null,
    createdAt: row.created_at
  };
}

function mapPaymentRow(row: DbPaymentRow, usdtRate: number) {
  const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  const creditInr = roundMoney(Number(row.amount) || 0);
  const payUsd =
    typeof meta.payUsd === 'number'
      ? meta.payUsd
      : roundMoney(creditInr / Math.max(1, usdtRate) / 3);
  const payableInr =
    typeof meta.payableInr === 'number'
      ? meta.payableInr
      : roundMoney(payUsd * Math.max(1, usdtRate));
  const rawStatus = String(row.status || 'PENDING').toUpperCase();
  const status =
    rawStatus === 'COMPLETED' || rawStatus === 'PAID' || rawStatus === 'APPROVED'
      ? 'COMPLETED'
      : rawStatus === 'REJECTED' || rawStatus === 'FAILED'
        ? 'REJECTED'
        : 'PENDING';

  return {
    id: row.id,
    paymentId: row.payment_id,
    username: row.username,
    payUsd,
    creditInr,
    payableInr,
    method: typeof meta.method === 'string' ? meta.method : String(row.currency || 'UPI'),
    utr: typeof meta.utr === 'string' ? meta.utr : String(row.order_id || row.payment_id),
    status,
    createdAt: row.created_at
  };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const [{ products, system }, actor] = await Promise.all([
      loadPortalCatalogAndSettings(),
      resolveSessionAccount(request)
    ]);

    const origin = getOriginFromRequest(request);
    const hydratedSystem = {
      ...system,
      apiBaseUrl: system.apiBaseUrl || (origin ? `${origin}/api/v1` : '')
    };

    const buyerOrders = await getBuyerOrders();

    if (!actor) {
      return jsonResponse({
        user: null,
        roleView: 'buyer',
        products,
        keys: [],
        activities: [],
        deposits: [],
        accounts: [],
        buyerOrders: [],
        shopBot: { ...DEFAULT_SHOP_BOT },
        system: hydratedSystem,
        depositTiers: DEPOSIT_TIERS
      });
    }

    const isPrivileged = actor.role === 'owner' || actor.role === 'admin';
    const root = isRootOwner(actor);

    const [allAccounts, allLicenses, allActivities, allPayments, apiKey, shopBot] = await Promise.all([
      sbFetch<DbAccountRow[]>(
        '/rest/v1/rymon_accounts?select=id,username,email,role,balance,uplink,status,permissions,created_at&order=created_at.desc&limit=500'
      ),
      sbFetch<DbLicenseRow[]>(
        '/rest/v1/rymon_licenses?select=id,license_key,game,plan_duration,creator_username,devices_used,devices_max,device_hwid,status,expires_at,created_at,is_paused&order=created_at.desc&limit=500'
      ),
      sbFetch<DbActivityRow[]>(
        '/rest/v1/rymon_activities?select=id,title,event_type,game,details,actor_username,status,created_at&order=created_at.desc&limit=200'
      ),
      sbFetch<DbPaymentRow[]>(
        '/rest/v1/rymon_payments?select=id,payment_id,order_id,username,amount,currency,status,metadata,created_at&order=created_at.desc&limit=200'
      ),
      getApiKeyForUser(actor.username),
      getShopBotForUser(actor.username)
    ]);

    const visibleAccounts = allAccounts
      .filter((a) => {
        if (root) return true;
        if (a.username.toLowerCase() === 'debajoyti') return false;
        if (a.username.toLowerCase() === actor.username.toLowerCase()) return false;
        if (isPrivileged) return isInDownline(allAccounts, actor.username, a.username, false);
        return (a.uplink || '').trim().toLowerCase() === actor.username.toLowerCase();
      })
      .map((a) => ({
        id: a.id,
        username: a.username,
        email: a.email ?? '',
        role: (String(a.role || 'reseller').toLowerCase() as 'owner' | 'admin' | 'reseller' | 'streamer'),
        balance: roundMoney(Number(a.balance) || 0),
        uplink: a.uplink ?? 'debajoyti',
        status: (String(a.status || 'ACTIVE').toUpperCase() === 'BANNED' ? 'BANNED' : 'ACTIVE') as 'ACTIVE' | 'BANNED',
        permissions: mapPermissionsFromDb(a.permissions, a.role, a.username) as AccountPermissions,
        createdAt: a.created_at
      }));

    const visibleKeys = allLicenses
      .filter((lic) => {
        if (root) return true;
        const creator = (lic.creator_username || '').trim().toLowerCase();
        if (creator === 'debajoyti') return false;
        if (isPrivileged) return isInDownline(allAccounts, actor.username, creator, true);
        return creator === actor.username.toLowerCase();
      })
      .map(mapLicenseRow);

    const visibleActivities = allActivities
      .filter((act) => {
        if (root) return true;
        const who = (act.actor_username || '').trim().toLowerCase();
        if (isPrivileged) return who === '' || isInDownline(allAccounts, actor.username, who, true);
        return who === actor.username.toLowerCase();
      })
      .map((act) => ({
        id: act.id,
        title: act.title,
        eventType: act.event_type,
        game: act.game ?? '',
        details: act.details ?? '',
        actorUsername: act.actor_username ?? '',
        status: act.status,
        createdAt: act.created_at
      }));

    const visibleDeposits = allPayments
      .filter((p) => {
        if (root || actor.role === 'owner') return true;
        const who = (p.username || '').trim().toLowerCase();
        if (actor.role === 'admin') {
          return who === 'buyer_store' || isInDownline(allAccounts, actor.username, who, true);
        }
        return who === actor.username.toLowerCase();
      })
      .map((p) => mapPaymentRow(p, hydratedSystem.usdtToInrRate));

    return jsonResponse({
      user: {
        id: actor.id,
        username: actor.username,
        email: actor.email,
        role: actor.role,
        balance: actor.balance,
        uplink: actor.uplink,
        status: actor.status,
        permissions: actor.permissions,
        apiKey
      },
      roleView: actor.role,
      products,
      keys: visibleKeys,
      activities: visibleActivities,
      deposits: visibleDeposits,
      accounts: visibleAccounts,
      buyerOrders: root || isPrivileged ? buyerOrders : buyerOrders.slice(0, 12),
      shopBot,
      system: hydratedSystem,
      depositTiers: DEPOSIT_TIERS
    });
  } catch (err) {
    console.error('GET /api/portal/state failed:', err);
    return jsonResponse(
      {
        user: null,
        roleView: 'buyer',
        products: [],
        keys: [],
        activities: [],
        deposits: [],
        accounts: [],
        buyerOrders: [],
        shopBot: { ...DEFAULT_SHOP_BOT },
        system: {
          brandName: 'MONTAGE CORPORATION',
          apiBaseUrl: '',
          upiId: '',
          trc20Address: '',
          usdtToInrRate: 90,
          allowBuyerSelfHwidReset: true,
          maintenanceMode: false
        },
        depositTiers: DEPOSIT_TIERS,
        error: err instanceof Error ? err.message : 'Failed to load state'
      },
      500
    );
  }
}
