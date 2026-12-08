import {
  errorResponse,
  jsonResponse,
  mintLicenseKeys,
  readJsonBody,
  resolveSessionAccount
} from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor) {
      return errorResponse('Unauthorized: Please sign in again.', 401);
    }

    if (actor.role === 'buyer') {
      return errorResponse('Forbidden: Buyer accounts must purchase licenses through Storefront checkout.', 403);
    }

    const body = await readJsonBody<{
      productId?: string;
      planSlot?: string;
      durationId?: number;
      quantity?: number;
      devicesMax?: number;
      prefix?: string;
      idempotencyKey?: string;
    }>(request);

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
    const message = err instanceof Error ? err.message : 'Failed to generate keys.';
    console.error('POST /api/keys/generate error:', err);
    return errorResponse(message, 400);
  }
}
