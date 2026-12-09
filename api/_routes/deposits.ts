import { submitDepositRequest } from '../_lib/depositHelper.js';
import { errorResponse, readJsonBody, resolveSessionAccount } from '../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor) {
      return errorResponse('Unauthorized: Please sign in again.', 401);
    }

    if (actor.role === 'buyer' || (actor.role !== 'owner' && !actor.permissions.deposits && !actor.permissions.addBalance)) {
      return errorResponse('Permission denied: Deposits are disabled on this account.', 403);
    }

    const body = await readJsonBody<{
      tier?: unknown;
      method?: string;
      utr?: string;
    }>(request);

    return submitDepositRequest({
      request,
      actor,
      tierInput: body.tier,
      methodRaw: typeof body.method === 'string' ? body.method.trim() : 'UPI',
      utrRaw: typeof body.utr === 'string' ? body.utr : '',
      metadataKind: 'seller_deposit'
    });
  } catch (err) {
    console.error('POST /api/deposits error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Failed to submit deposit.', 500);
  }
}
