import { applyRateLimitHeaders, enforceRateLimit } from '../_lib/rateLimit.js';
import {
  errorResponse,
  extractBearerToken,
  handleRouteError,
  jsonResponse,
  mintLicenseKeys,
  readJsonBody,
  resolveApiKeyAccount
} from '../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  const ipGate = enforceRateLimit(request, {
    bucket: 'v1_generate_key_ip',
    limit: 45,
    windowMs: 60_000,
    message: 'API rate limit exceeded for this IP. Please slow down.'
  });
  if (ipGate.blockedResponse) return ipGate.blockedResponse;

  try {
    const token = extractBearerToken(request);
    if (!token) {
      return applyRateLimitHeaders(errorResponse('Missing Authorization: Bearer <API_KEY> header.', 401), ipGate.result);
    }

    if (process.env.ENABLE_EXTERNAL_V1_API !== '1') {
      return applyRateLimitHeaders(
        errorResponse('Forbidden: External API key minting is disabled on this portal.', 403),
        ipGate.result
      );
    }

    const actor = await resolveApiKeyAccount(token);
    if (!actor) {
      return applyRateLimitHeaders(errorResponse('Invalid or revoked Bearer API key.', 401), ipGate.result);
    }

    if (actor.role !== 'owner' && !actor.permissions.apiAccess) {
      return applyRateLimitHeaders(errorResponse('Forbidden: API access is disabled on this account.', 403), ipGate.result);
    }

    const actorGate = enforceRateLimit(request, {
      bucket: 'v1_generate_key_actor',
      keySuffix: actor.username.toLowerCase(),
      limit: 30,
      windowMs: 60_000,
      message: 'API key generation rate limit exceeded for this account.'
    });
    if (actorGate.blockedResponse) return actorGate.blockedResponse;

    const body = await readJsonBody<{
      product_id?: string;
      productId?: string;
      product?: string;
      duration_id?: number | string;
      plan?: string;
      planSlot?: string;
      quantity?: number | string;
      devices_max?: number | string;
      devicesMax?: number | string;
      prefix?: string;
      idempotency_key?: string;
      idempotencyKey?: string;
    }>(request);

    const parsedDurationId =
      body.duration_id !== undefined && body.duration_id !== null && body.duration_id !== ''
        ? Number(body.duration_id)
        : undefined;

    if (parsedDurationId !== undefined && (!Number.isInteger(parsedDurationId) || parsedDurationId < 0)) {
      return errorResponse('Invalid duration_id: must be a non-negative integer.', 400);
    }

    const result = await mintLicenseKeys({
      actor,
      productId: body.product_id || body.productId || body.product,
      planSlot: body.plan || body.planSlot,
      durationId: parsedDurationId,
      quantity: body.quantity !== undefined ? Number(body.quantity) : 1,
      devicesMax: body.devices_max !== undefined ? Number(body.devices_max) : body.devicesMax !== undefined ? Number(body.devicesMax) : 1,
      prefix: body.prefix || 'MONTAGE',
      idempotencyKey: body.idempotency_key || body.idempotencyKey
    });

    return applyRateLimitHeaders(
      jsonResponse({
        success: true,
        idempotent: result.idempotent,
        product: result.product,
        plan: result.plan,
        quantity: result.keys.length,
        key: result.keys[0] ?? '',
        keys: result.keys,
        total_cost_usd: result.totalCostUsd,
        remaining_balance_usd: result.remainingBalanceUsd
      }),
      actorGate.result
    );
  } catch (err) {
    return handleRouteError('POST /api/v1/generate_key', err, 'API key generation failed.', 400, true);
  }
}
