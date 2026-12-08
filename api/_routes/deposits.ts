import crypto from 'node:crypto';
import { computeDepositAmounts, resolveTierForDeposit } from '../_lib/portalConfig.js';
import {
  errorResponse,
  jsonResponse,
  loadSystemConfig,
  readJsonBody,
  resolveSessionAccount,
  sbFetch
} from '../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor) {
      return errorResponse('Unauthorized: Please sign in again.', 401);
    }

    if (actor.role !== 'owner' && !actor.permissions.deposits && !actor.permissions.addBalance) {
      return errorResponse('Permission denied: Deposits are disabled on this account.', 403);
    }

    const body = await readJsonBody<{
      tier?: unknown;
      method?: string;
      utr?: string;
    }>(request);

    const serverTier = resolveTierForDeposit(body.tier);
    if (!serverTier) {
      return errorResponse('Invalid deposit tier selected.', 400);
    }

    const utr = typeof body.utr === 'string' ? body.utr.trim() : '';
    if (utr.length < 4 || utr.length > 120) {
      return errorResponse('Valid payment reference / UTR (4-120 characters) is required.', 400);
    }

    const methodRaw = typeof body.method === 'string' ? body.method.trim() : 'UPI';
    const method = methodRaw === 'USDT (TRC20)' || methodRaw === 'TRC20' ? 'USDT (TRC20)' : 'UPI';

    const existing = await sbFetch<{ id: string }[]>(
      `/rest/v1/montage_deposits?utr=eq.${encodeURIComponent(utr)}&select=id&limit=1`
    );
    if (Array.isArray(existing) && existing.length > 0) {
      return errorResponse('This payment reference / UTR has already been submitted.', 409);
    }

    const system = await loadSystemConfig();
    const { payUsd, creditUsd, payableInr } = computeDepositAmounts(serverTier, system.usdtToInrRate);
    const paymentId = `MC_DEP_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

    await sbFetch('/rest/v1/montage_deposits', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        payment_id: paymentId,
        username: actor.username,
        pay_usd: payUsd,
        credit_usd: creditUsd,
        payable_inr: payableInr,
        method,
        utr,
        status: 'PENDING'
      })
    });

    await sbFetch('/rest/v1/montage_activities', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        title: 'Deposit Submitted',
        event_type: 'DEPOSIT',
        details: `${method} · Pay $${payUsd.toFixed(2)} (₹${payableInr.toFixed(2)}) -> Credit $${creditUsd.toFixed(2)} · Ref ${utr}`,
        actor_username: actor.username,
        status: 'PENDING'
      })
    }).catch((err) => console.error('Deposit activity log warning:', err));

    return jsonResponse({ success: true, paymentId, status: 'PENDING' });
  } catch (err) {
    console.error('POST /api/deposits error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Failed to submit deposit.', 500);
  }
}
