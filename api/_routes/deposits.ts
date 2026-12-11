import { enforceRateLimit } from '../_lib/rateLimit.js';
import { errorResponse, handleRouteError, readJsonBody, resolveSessionAccount } from '../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor) {
      return errorResponse('Unauthorized: Please sign in again.', 401);
    }

    if (actor.role === 'buyer' || (actor.role !== 'owner' && !actor.permissions.deposits && !actor.permissions.addBalance)) {
      return errorResponse('Permission denied: Deposits are disabled on this account.', 403);
    }

    const createGate = enforceRateLimit(request, {
      bucket: 'deposits_create_actor',
      keySuffix: actor.username.toLowerCase(),
      limit: 12,
      windowMs: 60_000,
      message: 'Too many deposit requests initiated. Please wait a minute before trying again.'
    });
    if (createGate.blockedResponse) return createGate.blockedResponse;

    await readJsonBody(request);
    return errorResponse(
      'External deposit payment gateway is not configured yet. Contact the Owner to credit your wallet manually.',
      503
    );
  } catch (err) {
    return handleRouteError('POST /api/deposits', err, 'Failed to process deposit request.', 500, true);
  }
}
