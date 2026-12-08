import crypto from 'node:crypto';
import { computeDepositAmounts, resolveTierForDeposit } from '../_lib/portalConfig.js';
import {
  errorResponse,
  getOriginFromRequest,
  jsonResponse,
  loadSystemConfig,
  readJsonBody,
  resolveSessionAccount,
  sbFetch
} from '../_lib/supabase.js';
import { createYoupiPaymentSession, loadYoupiSettings } from '../_lib/youpi.js';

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

    const serverTier = resolveTierForDeposit(body.tier);
    if (!serverTier) {
      return errorResponse('Invalid deposit tier selected.', 400);
    }

    const methodRaw = typeof body.method === 'string' ? body.method.trim() : 'UPI';
    const [system, youpiCfg] = await Promise.all([loadSystemConfig(), loadYoupiSettings()]);
    const { payUsd, creditUsd, payableInr } = computeDepositAmounts(serverTier, system.usdtToInrRate);
    const paymentId = `MC_DEP_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

    if (methodRaw === 'YOUPI_UPI') {
      if (!youpiCfg.enabled) {
        return errorResponse('Automated YouPI-PG UPI topup is not enabled.', 400);
      }
      const origin = getOriginFromRequest(request);
      const returnUrl = origin ? `${origin}/?youpi_deposit=${encodeURIComponent(paymentId)}` : undefined;
      const session = await createYoupiPaymentSession({
        orderId: paymentId,
        amountInr: payableInr,
        returnUrl,
        customer: { name: actor.username, email: actor.email || undefined },
        metadata: { kind: 'seller_deposit', username: actor.username, creditUsd },
        idempotencyKey: paymentId
      });

      await sbFetch('/rest/v1/montage_deposits', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          payment_id: paymentId,
          username: actor.username,
          pay_usd: payUsd,
          credit_usd: creditUsd,
          payable_inr: payableInr,
          method: 'YouPI UPI',
          utr: session.paymentId,
          youpi_payment_id: session.paymentId,
          youpi_status: session.status,
          settlement_state: 'PENDING',
          status: 'PENDING'
        })
      });

      await sbFetch('/rest/v1/montage_idempotency?on_conflict=idem_key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          idem_key: `youpi_checkout:${paymentId}`,
          actor_username: actor.username,
          response_json: { checkoutUrl: session.checkoutUrl, paymentId: session.paymentId }
        })
      }).catch(() => {});

      await sbFetch('/rest/v1/montage_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: 'YouPI Topup Initiated',
          event_type: 'DEPOSIT',
          details: `YouPI UPI · Pay $${payUsd.toFixed(2)} (₹${payableInr.toFixed(2)}) -> Credit $${creditUsd.toFixed(2)} · Ref ${paymentId}`,
          actor_username: actor.username,
          status: 'PENDING'
        })
      }).catch(() => {});

      return jsonResponse({
        success: true,
        paymentId,
        status: 'PENDING',
        checkoutUrl: session.checkoutUrl
      });
    }

    const utr = typeof body.utr === 'string' ? body.utr.trim() : '';
    if (utr.length < 4 || utr.length > 120) {
      return errorResponse('Valid payment reference / UTR (4-120 characters) is required.', 400);
    }

    const method = methodRaw === 'USDT (TRC20)' || methodRaw === 'TRC20' ? 'USDT (TRC20)' : 'UPI';

    const existing = await sbFetch<{ id: string }[]>(
      `/rest/v1/montage_deposits?utr=eq.${encodeURIComponent(utr)}&select=id&limit=1`
    );
    if (Array.isArray(existing) && existing.length > 0) {
      return errorResponse('This payment reference / UTR has already been submitted.', 409);
    }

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
