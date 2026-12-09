import { clearDuplicateBurst, enforceRateLimit, guardDuplicateBurst } from '../../_lib/rateLimit.js';
import {
  errorResponse,
  handleRouteError,
  jsonResponse,
  mintLicenseKeys,
  readJsonBody,
  resolveSessionAccount
} from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  let activeBurstKey = '';
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor) {
      return errorResponse('Unauthorized: Please sign in again.', 401);
    }

    if (actor.role === 'buyer') {
      return errorResponse('Forbidden: Buyer accounts must purchase licenses through Storefront checkout.', 403);
    }

    const actorGate = enforceRateLimit(request, {
      bucket: 'keys_generate_actor',
      keySuffix: actor.username.toLowerCase(),
      limit: 25,
      windowMs: 60_000,
      message: 'License generation rate limit exceeded. Please wait a moment and try again.'
    });
    if (actorGate.blockedResponse) return actorGate.blockedResponse;

    const body = await readJsonBody<{
      productId?: string;
      planSlot?: string;
      durationId?: number;
      quantity?: number;
      devicesMax?: number;
      prefix?: string;
      idempotencyKey?: string;
    }>(request);

    if (!body.idempotencyKey) {
      const burstKey = `keys_gen:${actor.username.toLowerCase()}:${body.productId || ''}:${body.planSlot || ''}:${body.durationId ?? ''}:${body.quantity ?? 1}:${body.devicesMax ?? 1}:${body.prefix || 'MONTAGE'}`;
      const dup = guardDuplicateBurst(burstKey, 1500);
      if (!dup.allowed) {
        return errorResponse('Duplicate key generation request ignored — please wait a second.', 429);
      }
      activeBurstKey = burstKey;
    }

    const result = await mintLicenseKeys({
      actor,
      productId: body.productId,
      planSlot: body.planSlot,
      durationId: typeof body.durationId === 'number' ? body.durationId : undefined,
      quantity: body.quantity,
      devicesMax: body.devicesMax,
      prefix: body.prefix,
      idempotencyKey: body.idempotencyKey
    });

    return jsonResponse({
      success: true,
      keys: result.keys,
      totalCostUsd: result.totalCostUsd,
      remainingBalanceUsd: result.remainingBalanceUsd,
      product: result.product,
      plan: result.plan,
      idempotent: result.idempotent
    });
  } catch (err) {
    if (activeBurstKey) {
      clearDuplicateBurst(activeBurstKey);
    }
    return handleRouteError('POST /api/keys/generate', err, 'Failed to generate keys.', 400, true);
  }
}
