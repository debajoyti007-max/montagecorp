import { fulfillBuyerOrderOnce } from './buyerFulfill.js';
import { roundMoney, type BuyerOrderRecord } from './portalConfig.js';
import {
  fetchRazorpayOrderPayments,
  fetchRazorpayPayment,
  loadRazorpaySettings,
  verifyRazorpayCheckoutSignature,
  type RazorpayPaymentEntity
} from './razorpay.js';
import { HttpError, sbFetch, sbRpc } from './supabase.js';

interface OrderMetaRow {
  idem_key: string;
  response_json?: {
    kind?: 'buyer_order' | 'deposit';
    internalId?: string;
    amountPaise?: number;
    username?: string;
  };
}

interface BuyerOrderFullDb {
  id: string;
  buyer_username: string;
  buyer_email: string;
  product_id: string;
  product_name: string;
  plan_slot: string;
  duration_id?: number;
  supplier_cost_usd?: number | string;
  amount_usd: number | string;
  amount_inr: number | string;
  method: string;
  payment_ref: string;
  status: string;
  license_key: string;
  created_at: string;
}

interface DepositDb {
  id: string;
  payment_id: string;
  username: string;
  credit_usd: number | string;
  payable_inr: number | string;
  utr: string;
  status: string;
}

async function resolveOwnerUsername(): Promise<string> {
  const owners = await sbFetch<{ username: string }[]>(
    '/rest/v1/montage_accounts?role=eq.owner&select=username&limit=1'
  );
  return Array.isArray(owners) && owners[0]?.username ? owners[0].username : 'razorpay_gateway';
}

async function assertPaymentIdNotUsedElsewhere(paymentId: string, expectedKind: 'buyer_order' | 'deposit', internalId: string): Promise<void> {
  const enc = encodeURIComponent(paymentId);
  const [ordRows, depRows] = await Promise.all([
    sbFetch<{ id: string }[]>(`/rest/v1/montage_buyer_orders?payment_ref=eq.${enc}&select=id&limit=1`),
    sbFetch<{ payment_id: string }[]>(`/rest/v1/montage_deposits?utr=eq.${enc}&select=payment_id&limit=1`)
  ]);

  const conflictOrd = Array.isArray(ordRows) ? ordRows.find((r) => expectedKind !== 'buyer_order' || r.id !== internalId) : null;
  const conflictDep = Array.isArray(depRows)
    ? depRows.find((r) => expectedKind !== 'deposit' || r.payment_id !== internalId)
    : null;

  if (conflictOrd || conflictDep) {
    throw new HttpError('This Razorpay payment ID has already been claimed by another transaction.', 409);
  }
}

async function resolveTargetByRazorpayOrder(razorpayOrderId: string): Promise<{
  kind: 'buyer_order' | 'deposit';
  internalId: string;
  amountPaise: number;
  username: string;
} | null> {
  const idemRows = await sbFetch<OrderMetaRow[]>(
    `/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(`rzp_order:${razorpayOrderId}`)}&select=idem_key,response_json&limit=1`
  );
  const meta = Array.isArray(idemRows) ? idemRows[0]?.response_json : null;
  if (meta?.kind && meta?.internalId) {
    return {
      kind: meta.kind,
      internalId: meta.internalId,
      amountPaise: Number(meta.amountPaise) || 100,
      username: String(meta.username || '')
    };
  }

  // Fallback query against buyer orders / deposits if mapping row wasn't stored
  const [ordRows, depRows] = await Promise.all([
    sbFetch<{ id: string; buyer_username: string; amount_inr: number | string }[]>(
      `/rest/v1/montage_buyer_orders?payment_ref=eq.${encodeURIComponent(razorpayOrderId)}&select=id,buyer_username,amount_inr&limit=1`
    ),
    sbFetch<{ payment_id: string; username: string; payable_inr: number | string }[]>(
      `/rest/v1/montage_deposits?utr=eq.${encodeURIComponent(razorpayOrderId)}&select=payment_id,username,payable_inr&limit=1`
    )
  ]);

  if (Array.isArray(ordRows) && ordRows[0]) {
    return {
      kind: 'buyer_order',
      internalId: ordRows[0].id,
      amountPaise: Math.max(100, Math.round((Number(ordRows[0].amount_inr) || 1) * 100)),
      username: ordRows[0].buyer_username
    };
  }
  if (Array.isArray(depRows) && depRows[0]) {
    return {
      kind: 'deposit',
      internalId: depRows[0].payment_id,
      amountPaise: Math.max(100, Math.round((Number(depRows[0].payable_inr) || 1) * 100)),
      username: depRows[0].username
    };
  }
  return null;
}

export async function verifyAndFulfillRazorpayPayment(params: {
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  signature?: string;
  verifyMode: 'checkout' | 'webhook' | 'sync';
  webhookPaymentEntity?: RazorpayPaymentEntity | null;
  actorUsername?: string;
  actorRole?: string;
}): Promise<{
  fulfilled: boolean;
  alreadyCompleted?: boolean;
  kind: 'buyer_order' | 'deposit';
  order?: BuyerOrderRecord;
  depositId?: string;
  balanceUsd?: number;
  razorpayStatus?: string;
  error?: string;
}> {
  const rzpOrderId = params.razorpayOrderId.trim();
  if (!rzpOrderId) {
    throw new HttpError('Missing Razorpay order ID.', 400);
  }

  const target = await resolveTargetByRazorpayOrder(rzpOrderId);
  if (!target) {
    throw new HttpError('Matching order or deposit not found for this Razorpay session.', 404);
  }

  const privileged = params.verifyMode === 'webhook' || params.actorRole === 'owner' || params.actorRole === 'admin';
  if (!privileged && params.actorUsername && target.username.toLowerCase() !== params.actorUsername.toLowerCase()) {
    throw new HttpError('Forbidden: Cannot verify another account transaction.', 403);
  }

  const cfg = await loadRazorpaySettings(true);
  let paymentEntity: RazorpayPaymentEntity | null = params.webhookPaymentEntity ?? null;
  let rzpPaymentId = (params.razorpayPaymentId || paymentEntity?.id || '').trim();

  if (params.verifyMode === 'checkout') {
    if (!rzpPaymentId || !params.signature) {
      throw new HttpError('Missing razorpay_payment_id or razorpay_signature.', 400);
    }
    if (!cfg.keySecret || !verifyRazorpayCheckoutSignature({
      orderId: rzpOrderId,
      paymentId: rzpPaymentId,
      signature: params.signature,
      keySecret: cfg.keySecret
    })) {
      throw new HttpError('Invalid Razorpay payment signature.', 400);
    }
    paymentEntity = await fetchRazorpayPayment(rzpPaymentId);
  } else if (params.verifyMode === 'sync') {
    const items = await fetchRazorpayOrderPayments(rzpOrderId);
    const captured =
      items.find((p) => p.status === 'captured') ||
      items.find((p) => p.status === 'authorized') ||
      items[0] ||
      null;
    paymentEntity = captured;
    rzpPaymentId = captured?.id || '';
  } else if (params.verifyMode === 'webhook' && !paymentEntity && rzpPaymentId && cfg.keySecret) {
    paymentEntity = await fetchRazorpayPayment(rzpPaymentId);
  }

  const paymentStatus = String(paymentEntity?.status || '').toLowerCase();
  if (!paymentEntity || !rzpPaymentId) {
    return {
      fulfilled: false,
      kind: target.kind,
      razorpayStatus: 'pending',
      error: 'No Razorpay payment found for this order yet.'
    };
  }

  if (paymentEntity.order_id && paymentEntity.order_id !== rzpOrderId) {
    throw new HttpError('Razorpay payment does not belong to this order.', 400);
  }
  if (Number(paymentEntity.amount || 0) < target.amountPaise) {
    throw new HttpError('Razorpay paid amount is less than expected order total.', 400);
  }
  if (paymentEntity.currency && String(paymentEntity.currency).toUpperCase() !== 'INR') {
    throw new HttpError('Unexpected Razorpay currency.', 400);
  }

  if (paymentStatus !== 'captured') {
    return {
      fulfilled: false,
      kind: target.kind,
      razorpayStatus: paymentStatus || 'pending'
    };
  }

  await assertPaymentIdNotUsedElsewhere(rzpPaymentId, target.kind, target.internalId);

  if (target.kind === 'buyer_order') {
    const rows = await sbFetch<BuyerOrderFullDb[]>(
      `/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(target.internalId)}&select=id,buyer_username,buyer_email,product_id,product_name,plan_slot,duration_id,supplier_cost_usd,amount_usd,amount_inr,method,payment_ref,status,license_key,created_at&limit=1`
    );
    const ord = Array.isArray(rows) ? rows[0] : null;
    if (!ord) throw new Error('Buyer order record not found.');

    if (ord.status === 'COMPLETED') {
      return {
        fulfilled: true,
        alreadyCompleted: true,
        kind: 'buyer_order',
        razorpayStatus: 'captured',
        order: {
          id: ord.id,
          buyerUsername: ord.buyer_username,
          buyerEmail: ord.buyer_email,
          key: ord.license_key,
          productName: ord.product_name,
          planDuration: ord.plan_slot,
          amountUsd: roundMoney(Number(ord.amount_usd) || 0),
          amountInr: roundMoney(Number(ord.amount_inr) || 0),
          method: ord.method,
          paymentRef: ord.payment_ref,
          status: 'COMPLETED',
          createdAt: ord.created_at
        }
      };
    }

    await sbFetch(`/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(ord.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        payment_ref: rzpPaymentId,
        updated_at: new Date().toISOString()
      })
    });

    const fulfilled = await fulfillBuyerOrderOnce(ord, params.actorUsername || '');
    if (!fulfilled.fulfilled) {
      return {
        fulfilled: false,
        kind: 'buyer_order',
        razorpayStatus: 'captured',
        error: fulfilled.error || 'Key fulfillment pending.'
      };
    }

    return {
      fulfilled: true,
      alreadyCompleted: fulfilled.alreadyCompleted,
      kind: 'buyer_order',
      razorpayStatus: 'captured',
      order: {
        id: ord.id,
        buyerUsername: ord.buyer_username,
        buyerEmail: ord.buyer_email,
        key: fulfilled.licenseKey,
        productName: ord.product_name,
        planDuration: ord.plan_slot,
        amountUsd: roundMoney(Number(ord.amount_usd) || 0),
        amountInr: roundMoney(Number(ord.amount_inr) || 0),
        method: ord.method,
        paymentRef: rzpPaymentId,
        status: 'COMPLETED',
        createdAt: ord.created_at
      }
    };
  }

  // Wallet credit deposit fulfillment (Buyer or Reseller)
  const deps = await sbFetch<DepositDb[]>(
    `/rest/v1/montage_deposits?payment_id=eq.${encodeURIComponent(target.internalId)}&select=id,payment_id,username,credit_usd,payable_inr,utr,status&limit=1`
  );
  const dep = Array.isArray(deps) ? deps[0] : null;
  if (!dep) throw new Error('Deposit record not found.');

  if (dep.status === 'PENDING') {
    await sbFetch(`/rest/v1/montage_deposits?id=eq.${encodeURIComponent(dep.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        utr: rzpPaymentId,
        updated_at: new Date().toISOString()
      })
    });

    const ownerUsername = await resolveOwnerUsername();
    const depRes = await sbRpc<{ success?: boolean; error?: string; newBalanceUsd?: number }>('rpc_montage_review_deposit', {
      p_actor_username: ownerUsername,
      p_deposit_id: dep.id,
      p_decision: 'COMPLETED'
    });
    if (!depRes?.success) {
      // Re-check if another concurrent webhook/callback just finished it cleanly
      const recheck = await sbFetch<{ status: string }[]>(
        `/rest/v1/montage_deposits?id=eq.${encodeURIComponent(dep.id)}&select=status&limit=1`
      );
      if (recheck?.[0]?.status !== 'COMPLETED') {
        throw new Error(depRes?.error || 'Failed crediting wallet deposit.');
      }
    }
  }

  const accRows = await sbFetch<{ balance_usd: number | string }[]>(
    `/rest/v1/montage_accounts?username=eq.${encodeURIComponent(dep.username)}&select=balance_usd&limit=1`
  );
  const balanceUsd = Array.isArray(accRows) && accRows[0] ? roundMoney(Number(accRows[0].balance_usd) || 0) : undefined;

  return {
    fulfilled: true,
    alreadyCompleted: dep.status === 'COMPLETED',
    kind: 'deposit',
    depositId: dep.payment_id,
    balanceUsd,
    razorpayStatus: 'captured'
  };
}

export async function cancelPendingRazorpayTransaction(params: {
  razorpayOrderId?: string;
  depositId?: string;
  orderId?: string;
  actorUsername: string;
  actorRole: string;
}): Promise<{
  cancelled: boolean;
  fulfilled: boolean;
  alreadyCompleted?: boolean;
  kind?: 'buyer_order' | 'deposit';
  order?: BuyerOrderRecord;
  balanceUsd?: number;
}> {
  const isPrivileged = params.actorRole === 'owner' || params.actorRole === 'admin';
  const rzpOrderId = (params.razorpayOrderId || '').trim();
  const depId = (params.depositId || '').trim();
  const ordId = (params.orderId || '').trim().toUpperCase();

  let kind: 'buyer_order' | 'deposit' | null = null;
  let internalKey = '';
  let rowId = '';
  let ownerUsername = '';
  let status = '';
  let resolvedRzpId = rzpOrderId;

  if (rzpOrderId) {
    const target = await resolveTargetByRazorpayOrder(rzpOrderId);
    if (target) {
      kind = target.kind;
      internalKey = target.internalId;
      ownerUsername = target.username;
    }
  }

  if ((!kind || kind === 'deposit') && (depId || (kind === 'deposit' && internalKey))) {
    const filter = depId
      ? `id=eq.${encodeURIComponent(depId)}`
      : `payment_id=eq.${encodeURIComponent(internalKey)}`;
    const deps = await sbFetch<DepositDb[]>(
      `/rest/v1/montage_deposits?${filter}&select=id,payment_id,username,credit_usd,payable_inr,utr,status&limit=1`
    );
    const dep = Array.isArray(deps) ? deps[0] : null;
    if (dep) {
      kind = 'deposit';
      rowId = dep.id;
      internalKey = dep.payment_id;
      ownerUsername = dep.username;
      status = dep.status;
      resolvedRzpId = resolvedRzpId || (dep.utr?.startsWith('order_') ? dep.utr : '');
    }
  }

  if ((!kind || kind === 'buyer_order') && (ordId || (kind === 'buyer_order' && internalKey))) {
    const filter = `id=eq.${encodeURIComponent(ordId || internalKey)}`;
    const ords = await sbFetch<BuyerOrderFullDb[]>(
      `/rest/v1/montage_buyer_orders?${filter}&select=id,buyer_username,buyer_email,product_id,product_name,plan_slot,duration_id,supplier_cost_usd,amount_usd,amount_inr,method,payment_ref,status,license_key,created_at&limit=1`
    );
    const ord = Array.isArray(ords) ? ords[0] : null;
    if (ord) {
      kind = 'buyer_order';
      rowId = ord.id;
      internalKey = ord.id;
      ownerUsername = ord.buyer_username;
      status = ord.status;
      resolvedRzpId = resolvedRzpId || (ord.payment_ref?.startsWith('order_') ? ord.payment_ref : '');
    }
  }

  if (!kind || !rowId) {
    return { cancelled: true, fulfilled: false };
  }

  if (!isPrivileged && ownerUsername.toLowerCase() !== params.actorUsername.toLowerCase()) {
    throw new HttpError('Forbidden: Cannot cancel another account checkout.', 403);
  }

  if (status === 'COMPLETED') {
    return { cancelled: false, fulfilled: true, alreadyCompleted: true, kind };
  }

  if (status === 'PENDING' && resolvedRzpId.startsWith('order_')) {
    const items = await fetchRazorpayOrderPayments(resolvedRzpId).catch(() => []);
    const captured = items.find((p) => p.status === 'captured');
    if (captured) {
      const fulfilled = await verifyAndFulfillRazorpayPayment({
        razorpayOrderId: resolvedRzpId,
        razorpayPaymentId: captured.id,
        verifyMode: 'sync',
        actorUsername: params.actorUsername,
        actorRole: params.actorRole
      });
      return {
        cancelled: false,
        fulfilled: fulfilled.fulfilled,
        kind: fulfilled.kind,
        order: fulfilled.order,
        balanceUsd: fulfilled.balanceUsd
      };
    }
  }

  if (kind === 'deposit') {
    await sbFetch(`/rest/v1/montage_deposits?id=eq.${encodeURIComponent(rowId)}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' }
    });
  } else {
    await sbFetch(`/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(rowId)}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' }
    });
  }

  if (resolvedRzpId) {
    await sbFetch(`/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(`rzp_order:${resolvedRzpId}`)}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' }
    }).catch(() => {});
  }

  return { cancelled: true, fulfilled: false, kind };
}
