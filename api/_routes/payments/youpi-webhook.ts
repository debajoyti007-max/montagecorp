import { fulfillBuyerOrderOnce } from '../../_lib/buyerFulfill.js';
import { errorResponse, jsonResponse, sbFetch, sbRpc } from '../../_lib/supabase.js';
import { loadYoupiSettings, verifyYoupiWebhookSignature } from '../../_lib/youpi.js';

interface BuyerOrderRow {
  id: string;
  product_id: string;
  product_name: string;
  plan_slot: string;
  duration_id?: number;
  supplier_cost_usd?: number | string;
  status: string;
  license_key: string;
  youpi_payment_id?: string;
}

interface DepositRow {
  id: string;
  payment_id: string;
  username: string;
  credit_usd: number | string;
  status: string;
  youpi_payment_id?: string;
}

export async function POST(request: Request): Promise<Response> {
  try {
    const rawBody = await request.text();
    if (!rawBody.trim()) {
      return errorResponse('Empty webhook payload.', 400);
    }

    const cfg = await loadYoupiSettings();
    if (!cfg.webhookSecret) {
      return errorResponse('YouPI-PG webhook secret is not configured.', 503);
    }

    if (!verifyYoupiWebhookSignature(rawBody, request.headers, cfg.webhookSecret)) {
      return errorResponse('Invalid webhook signature.', 401);
    }

    let eventPayload: Record<string, unknown>;
    try {
      eventPayload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return errorResponse('Malformed webhook JSON.', 400);
    }

    const event = String(eventPayload.event || request.headers.get('x-gateway-event') || '')
      .trim()
      .toUpperCase();
    const deliveryId = String(eventPayload.deliveryId || request.headers.get('x-gateway-delivery-id') || '').trim();
    const paymentId = String(eventPayload.paymentId || '').trim();
    const orderId = String(eventPayload.orderId || '').trim();
    const utr = String(eventPayload.utr || '').trim();
    const settlementState = String(eventPayload.settlementState || '').trim().toUpperCase();

    if (!event || (!orderId && !paymentId)) {
      return errorResponse('Webhook missing event or order identifier.', 400);
    }

    const idemKey = `youpi_wh:${deliveryId || `${paymentId || orderId}:${event}`}`;
    const existingDelivery = await sbFetch<{ idem_key: string }[]>(
      `/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(idemKey)}&select=idem_key&limit=1`
    );
    if (Array.isArray(existingDelivery) && existingDelivery.length > 0) {
      return jsonResponse({ received: true, deduplicated: true, deliveryId });
    }

    const markProcessed = async () => {
      await sbFetch('/rest/v1/montage_idempotency?on_conflict=idem_key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          idem_key: idemKey,
          actor_username: 'youpi_webhook',
          response_json: { event, paymentId, orderId, settlementState, utr }
        })
      }).catch(() => {});
    };

    const nowIso = new Date().toISOString();
    const isReconciled = event === 'RECONCILED' || settlementState === 'RECONCILED';
    const isObserved = event === 'OBSERVED_SUCCESS';
    const shouldFulfill =
      isReconciled || (isObserved && cfg.autoFulfillOnObserved) || (event === 'SUCCESS' && settlementState === 'RECONCILED');

    // 1. Try matching Seller Deposit by orderId OR stored youpi_payment_id
    let dep: DepositRow | null = null;
    if (!orderId || orderId.startsWith('MC_DEP_')) {
      const queryFilter = orderId
        ? `payment_id=eq.${encodeURIComponent(orderId)}`
        : `youpi_payment_id=eq.${encodeURIComponent(paymentId)}`;
      const deps = await sbFetch<DepositRow[]>(
        `/rest/v1/montage_deposits?${queryFilter}&select=id,payment_id,username,credit_usd,status,youpi_payment_id&limit=1`
      );
      dep = Array.isArray(deps) ? deps[0] ?? null : null;
    }

    if (dep) {
      await sbFetch(`/rest/v1/montage_deposits?id=eq.${encodeURIComponent(dep.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          youpi_payment_id: paymentId || dep.youpi_payment_id || '',
          youpi_status: event,
          settlement_state: settlementState,
          updated_at: nowIso
        })
      });

      let depFulfilled = dep.status === 'COMPLETED';
      let depRpcOk = true;
      if (dep.status === 'PENDING' && shouldFulfill) {
        const owners = await sbFetch<{ username: string }[]>(
          '/rest/v1/montage_accounts?role=eq.owner&select=username&limit=1'
        );
        const ownerUsername = Array.isArray(owners) && owners[0]?.username ? owners[0].username : 'system';
        const depRes = await sbRpc<{ success?: boolean; error?: string }>('rpc_montage_review_deposit', {
          p_actor_username: ownerUsername,
          p_deposit_id: dep.id,
          p_decision: 'COMPLETED'
        });
        depRpcOk = Boolean(depRes?.success);
        depFulfilled = depRpcOk;
      }

      await sbFetch('/rest/v1/montage_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: `YouPI Deposit ${event}`,
          event_type: 'YOUPI_WEBHOOK',
          details: `${dep.payment_id} · @${dep.username} · ${event}${utr ? ` · UTR ${utr}` : ''}`,
          actor_username: dep.username,
          status: depFulfilled ? 'SUCCESS' : 'PENDING'
        })
      }).catch(() => {});

      if (!shouldFulfill || depRpcOk) {
        await markProcessed();
      }
      return jsonResponse({ received: true, kind: 'deposit', event, fulfilled: depFulfilled });
    }

    // 2. Try matching Buyer Storefront Order by orderId OR stored youpi_payment_id
    const ordQueryFilter = orderId
      ? `id=eq.${encodeURIComponent(orderId)}`
      : `youpi_payment_id=eq.${encodeURIComponent(paymentId)}`;
    const orders = await sbFetch<BuyerOrderRow[]>(
      `/rest/v1/montage_buyer_orders?${ordQueryFilter}&select=id,product_id,product_name,plan_slot,duration_id,supplier_cost_usd,status,license_key,youpi_payment_id&limit=1`
    );
    const ord = Array.isArray(orders) ? orders[0] : null;

    if (ord) {
      await sbFetch(`/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(ord.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          youpi_payment_id: paymentId || ord.youpi_payment_id || '',
          youpi_status: event,
          settlement_state: settlementState,
          ...(utr ? { payment_ref: utr } : {}),
          updated_at: nowIso
        })
      });

      let fulfilled = ord.status === 'COMPLETED';
      if (ord.status === 'PENDING' && shouldFulfill) {
        const res = await fulfillBuyerOrderOnce(ord);
        fulfilled = res.fulfilled;
      }

      await sbFetch('/rest/v1/montage_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: `YouPI Order ${event}`,
          event_type: 'YOUPI_WEBHOOK',
          product_name: ord.product_name,
          details: `${ord.id} · ${event}${utr ? ` · UTR ${utr}` : ''}`,
          actor_username: 'youpi_webhook',
          status: fulfilled ? 'SUCCESS' : 'PENDING'
        })
      }).catch(() => {});

      // Keep delivery retryable if a fulfillment attempt failed without completion
      if (!shouldFulfill || fulfilled) {
        await markProcessed();
      }
      return jsonResponse({ received: true, kind: 'buyer_order', event, fulfilled });
    }

    return jsonResponse({ received: true, matched: false, event, orderId, paymentId });
  } catch (err) {
    console.error('POST /api/payments/youpi-webhook error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Webhook processing failed.', 500);
  }
}
