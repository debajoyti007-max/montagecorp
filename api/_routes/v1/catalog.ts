import { roundMoney } from '../../_lib/portalConfig.js';
import { enforceRateLimit } from '../../_lib/rateLimit.js';
import {
  errorResponse,
  extractBearerToken,
  handleRouteError,
  jsonResponse,
  loadProducts,
  resolveApiKeyAccount
} from '../../_lib/supabase.js';

export async function GET(request: Request): Promise<Response> {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return errorResponse('Missing Authorization: Bearer <API_KEY> header.', 401);
    }

    if (process.env.ENABLE_EXTERNAL_V1_API !== '1') {
      return errorResponse('Forbidden: External catalog API is disabled on this portal.', 403);
    }

    const actor = await resolveApiKeyAccount(token);
    if (!actor) {
      return errorResponse('Invalid or revoked Bearer API key.', 401);
    }

    if (actor.role !== 'owner' && !actor.permissions.apiAccess) {
      return errorResponse('Forbidden: API access is disabled on this account.', 403);
    }

    const catalogGate = enforceRateLimit(request, {
      bucket: 'v1_catalog_actor',
      keySuffix: actor.username.toLowerCase(),
      limit: 60,
      windowMs: 60_000,
      message: 'Catalog API rate limit exceeded.'
    });
    if (catalogGate.blockedResponse) return catalogGate.blockedResponse;

    const products = await loadProducts();
    const active = products.filter(
      (p) =>
        p.status === 'ACTIVE' &&
        (actor.role === 'owner' || actor.allowedProducts.length === 0 || actor.allowedProducts.includes(p.id))
    );

    const catalog: {
      duration_id: number;
      product_id: string;
      name: string;
      platform: string;
      duration: string;
      list_price_usd: number;
      price_usd: number;
      discount_percent: number;
      stock: number;
      is_custom: boolean;
    }[] = [];

    for (const p of active) {
      p.variants.forEach((v, idx) => {
        const listPrice = roundMoney(v.priceUsd);
        const effPrice =
          actor.role === 'owner'
            ? listPrice
            : roundMoney(listPrice * ((100 - actor.discountPercent) / 100));
        catalog.push({
          duration_id: v.durationId ?? idx,
          product_id: p.id,
          name: p.name,
          platform: p.platform,
          duration: v.slot,
          list_price_usd: listPrice,
          price_usd: effPrice,
          discount_percent: actor.discountPercent,
          stock: v.stock ?? 0,
          is_custom: Boolean(v.isCustom)
        });
      });
    }

    return jsonResponse({
      success: true,
      account: actor.username,
      role: actor.role,
      balance_usd: actor.balanceUsd,
      discount_percent: actor.discountPercent,
      catalog
    });
  } catch (err) {
    return handleRouteError('GET /api/v1/catalog', err, 'Failed to load catalog.');
  }
}
