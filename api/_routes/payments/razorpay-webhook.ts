import { verifyAndFulfillRazorpayPayment } from '../../_lib/razorpayFulfill.js';
import {
  loadRazorpaySettings,
  verifyRazorpayWebhookSignature,
  type RazorpayPaymentEntity
} from '../../_lib/razorpay.js';
import { errorResponse, jsonResponse, sbFetch } from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const rawBody = await request.text();
    if (!rawBody.trim()) {
      return errorResponse('Empty webhook payload.', 400);
    }

    const cfg = await loadRazorpaySettings(true);
    if (!cfg.webhookSecret) {
      return errorResponse('Razorpay webhook secret is not configured.', 503);
    }

    const sigHeader =
      request.headers.get('x-razorpay-signature') || request.headers.get('X-Razorpay-Signature') || '';
    if (!verifyRazorpayWebhookSignature(rawBody, sigHeader, cfg.webhookSecret)) {
      return errorResponse('Invalid Razorpay webhook signature.', 401);
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return errorResponse('Malformed webhook JSON.', 400);
    }

    const event = String(payload.event || '').trim().toLowerCase();
    const deliveryId = String(request.headers.get('x-razorpay-event-id') || '').trim();
    const bodyPayload = (payload.payload as Record<string, unknown> | undefined) || {};
    const paymentWrapper = bodyPayload.payment as { entity?: RazorpayPaymentEntity } | undefined;
    const orderWrapper = bodyPayload.order as { entity?: { id?: string } } | undefined;
    const paymentEntity = paymentWrapper?.entity ?? null;
    const razorpayPaymentId = String(paymentEntity?.id || '').trim();
    const razorpayOrderId = String(paymentEntity?.order_id || orderWrapper?.entity?.id || '').trim();

    if (event !== 'payment.captured' && event !== 'order.paid') {
      return jsonResponse({ received: true, ignored: true, event });
    }

    if (!razorpayOrderId || !razorpayPaymentId) {
      return errorResponse('Razorpay webhook missing order_id or payment id.', 400);
    }

    const idemKey = `rzp_wh:${deliveryId || `${razorpayOrderId}:${razorpayPaymentId}:${event}`}`;
    const existing = await sbFetch<{ idem_key: string }[]>(
      `/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(idemKey)}&select=idem_key&limit=1`
    );
    if (Array.isArray(existing) && existing.length > 0) {
      return jsonResponse({ received: true, deduplicated: true, deliveryId });
    }

    const res = await verifyAndFulfillRazorpayPayment({
      razorpayOrderId,
      razorpayPaymentId,
      verifyMode: 'webhook',
      webhookPaymentEntity: paymentEntity
    });

    await sbFetch('/rest/v1/montage_activities', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        title: `Razorpay ${event}`,
        event_type: 'RAZORPAY_WEBHOOK',
        details: `${res.kind} · Order ${razorpayOrderId} · Pay ${razorpayPaymentId}`,
        actor_username: 'razorpay_webhook',
        status: res.fulfilled ? 'SUCCESS' : 'PENDING'
      })
    }).catch(() => {});

    if (res.fulfilled) {
      await sbFetch('/rest/v1/montage_idempotency?on_conflict=idem_key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          idem_key: idemKey,
          actor_username: 'razorpay_webhook',
          response_json: { event, razorpayOrderId, razorpayPaymentId, kind: res.kind }
        })
      }).catch(() => {});
    }

    return jsonResponse({ received: true, ...res });
  } catch (err) {
    console.error('POST /api/payments/razorpay-webhook error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Razorpay webhook failed.', 500);
  }
}
