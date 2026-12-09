import crypto from 'node:crypto';
import { computeDepositAmounts, resolveTierForDeposit } from './portalConfig.js';
import { createRazorpayOrder, loadRazorpaySettings } from './razorpay.js';
import {
  errorResponse,
  jsonResponse,
  loadSystemConfig,
  sbFetch,
  type SessionActor
} from './supabase.js';

export async function submitDepositRequest(params: {
  actor: SessionActor;
  tierInput: unknown;
  methodRaw?: string;
  metadataKind: 'seller_deposit' | 'buyer_deposit';
}): Promise<Response> {
  const { actor, tierInput, methodRaw = 'RAZORPAY', metadataKind } = params;

  if (methodRaw !== 'RAZORPAY') {
    return errorResponse('Razorpay is the only supported deposit payment gateway.', 400);
  }

  const serverTier = resolveTierForDeposit(tierInput, actor.role);
  if (!serverTier) {
    return errorResponse('Invalid deposit tier selected.', 400);
  }

  const [system, rzpCfg] = await Promise.all([loadSystemConfig(), loadRazorpaySettings()]);
  if (!rzpCfg.enabled) {
    return errorResponse('Razorpay payment gateway is not enabled yet.', 400);
  }

  const { payUsd, creditUsd, payableInr } = computeDepositAmounts(serverTier, system.usdtToInrRate);
  const paymentId = `MC_DEP_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

  const rzpOrder = await createRazorpayOrder({
    receipt: paymentId,
    amountInr: payableInr,
    notes: {
      kind: metadataKind,
      internal_id: paymentId,
      username: actor.username,
      credit_usd: creditUsd.toFixed(2)
    }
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
      method: 'Razorpay',
      utr: rzpOrder.razorpayOrderId,
      status: 'PENDING'
    })
  });

  await sbFetch('/rest/v1/montage_idempotency?on_conflict=idem_key', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      idem_key: `rzp_order:${rzpOrder.razorpayOrderId}`,
      actor_username: actor.username,
      response_json: {
        kind: 'deposit',
        internalId: paymentId,
        amountPaise: rzpOrder.amountPaise,
        username: actor.username
      }
    })
  }).catch(() => {});

  await sbFetch('/rest/v1/montage_activities', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      title: metadataKind === 'buyer_deposit' ? 'Buyer Razorpay Topup Initiated' : 'Razorpay Deposit Initiated',
      event_type: 'DEPOSIT',
      details: `Razorpay · Pay $${payUsd.toFixed(2)} (₹${payableInr.toFixed(2)}) -> Credit $${creditUsd.toFixed(2)} · Ref ${paymentId}`,
      actor_username: actor.username,
      status: 'PENDING'
    })
  }).catch(() => {});

  return jsonResponse({
    success: true,
    paymentId,
    status: 'PENDING',
    razorpay: {
      keyId: rzpOrder.keyId,
      orderId: rzpOrder.razorpayOrderId,
      amountPaise: rzpOrder.amountPaise,
      currency: rzpOrder.currency,
      name: system.brandName || 'MONTAGE CORPORATION',
      description: `Wallet Credits +$${creditUsd.toFixed(2)}`,
      receiptId: paymentId,
      prefill: {
        name: actor.username,
        ...(actor.email ? { email: actor.email } : {})
      }
    }
  });
}
