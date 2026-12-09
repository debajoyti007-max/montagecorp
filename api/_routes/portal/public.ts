import {
  DEFAULT_SHOP_BOT,
  DEPOSIT_TIERS
} from '../../_lib/portalConfig.js';
import { loadRazorpaySettings } from '../../_lib/razorpay.js';
import { stripSupplierMarginsForPublic } from '../../_lib/supplier.js';
import {
  getOriginFromRequest,
  loadProducts,
  loadSystemConfig,
  sbFetch
} from '../../_lib/supabase.js';

export async function buildPublicPortalPayload(origin: string, bypassCache = false) {
  const needsOwnerCheck = Boolean(process.env.MONTAGE_SETUP_KEY?.trim());
  const [products, system, razorpaySettings, ownerRows] = await Promise.all([
    loadProducts(bypassCache),
    loadSystemConfig(bypassCache),
    loadRazorpaySettings(bypassCache),
    needsOwnerCheck
      ? sbFetch<{ id: string }[]>('/rest/v1/montage_accounts?role=eq.owner&select=id&limit=1')
      : Promise.resolve([{ id: 'configured' }])
  ]);

  const hydratedSystem = {
    ...system,
    apiBaseUrl: system.apiBaseUrl || (origin ? `${origin}/api/v1` : '')
  };
  const needsOwnerSetup = needsOwnerCheck && (!ownerRows || ownerRows.length === 0);
  const safeRazorpayPublic = {
    enabled: razorpaySettings.publicConfig.enabled,
    keyId: razorpaySettings.publicConfig.enabled ? razorpaySettings.publicConfig.keyId : '',
    hasKeySecret: razorpaySettings.publicConfig.hasKeySecret,
    maskedKeySecret: '',
    hasWebhookSecret: razorpaySettings.publicConfig.hasWebhookSecret,
    maskedWebhookSecret: ''
  };

  return {
    products,
    hydratedSystem,
    razorpaySettings,
    safeRazorpayPublic,
    needsOwnerSetup,
    publicBody: {
      user: null,
      roleView: 'buyer' as const,
      needsOwnerSetup,
      products: stripSupplierMarginsForPublic(products.filter((p) => p.status !== 'INACTIVE')),
      keys: [],
      activities: [],
      deposits: [],
      accounts: [],
      buyerOrders: [],
      shopBot: { ...DEFAULT_SHOP_BOT },
      system: hydratedSystem,
      razorpay: safeRazorpayPublic,
      depositTiers: DEPOSIT_TIERS
    }
  };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const origin = getOriginFromRequest(request);
    const { publicBody } = await buildPublicPortalPayload(origin, false);
    return new Response(JSON.stringify(publicBody), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, s-maxage=45, stale-while-revalidate=300'
      }
    });
  } catch (err) {
    console.error('GET /api/portal/public failed:', err);
    return new Response(
      JSON.stringify({
        user: null,
        roleView: 'buyer',
        products: [],
        error: err instanceof Error ? err.message : 'Failed to load public showcase'
      }),
      {
        status: 500,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      }
    );
  }
}
