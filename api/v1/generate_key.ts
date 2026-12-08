import {
  errorResponse,
  extractBearerToken,
  isRootOwner,
  jsonResponse,
  mintLicenseKeys,
  readJsonBody,
  resolveApiKeyAccount
} from '../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return errorResponse('Missing Authorization: Bearer <API_KEY> header.', 401);
    }

    const actor = await resolveApiKeyAccount(token);
    if (!actor) {
      return errorResponse('Invalid or revoked Bearer API key.', 401);
    }

    if (!isRootOwner(actor) && actor.role !== 'owner' && !actor.permissions.apiAccess) {
      return errorResponse('Forbidden: API access is disabled on this account.', 403);
    }

    const body = await readJsonBody<{
      product_id?: string;
      productId?: string;
      game?: string;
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
      productId: body.product_id || body.productId || body.game,
      planSlot: body.plan || body.planSlot,
      durationId: parsedDurationId,
      quantity: body.quantity !== undefined ? Number(body.quantity) : 1,
      devicesMax: body.devices_max !== undefined ? Number(body.devices_max) : body.devicesMax !== undefined ? Number(body.devicesMax) : 1,
      prefix: body.prefix || 'MONTAGE',
      idempotencyKey: body.idempotency_key || body.idempotencyKey
    });

    return jsonResponse({
      success: true,
      idempotent: result.idempotent,
      product: result.product,
      plan: result.plan,
      quantity: result.keys.length,
      key: result.keys[0] ?? '',
      keys: result.keys,
      total_cost: result.totalCost,
      remaining_balance: result.remainingBalance
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'API key generation failed.';
    console.error('POST /api/v1/generate_key error:', err);
    return errorResponse(message, 400);
  }
}
