import { submitDepositRequest } from '../_lib/depositHelper.js';
import { cancelPendingRazorpayTransaction, verifyAndFulfillRazorpayPayment } from '../_lib/razorpayFulfill.js';
import { errorResponse, HttpError, jsonResponse, readJsonBody, resolveSessionAccount } from '../_lib/supabase.js';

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
      action?: 'create' | 'verify_razorpay' | 'sync_razorpay' | 'cancel_razorpay';
      tier?: unknown;
      method?: string;
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
      razorpayOrderId?: string;
    }>(request);

    if (body.action === 'cancel_razorpay') {
      const orderId = (body.razorpay_order_id || body.razorpayOrderId || '').trim();
      const res = await cancelPendingRazorpayTransaction({
        razorpayOrderId: orderId,
        actorUsername: actor.username,
        actorRole: actor.role
      });
      return jsonResponse({ success: true, ...res });
    }

    if (body.action === 'verify_razorpay' || body.action === 'sync_razorpay') {
      const orderId = (body.razorpay_order_id || body.razorpayOrderId || '').trim();
      const res = await verifyAndFulfillRazorpayPayment({
        razorpayOrderId: orderId,
        razorpayPaymentId: body.razorpay_payment_id,
        signature: body.razorpay_signature,
        verifyMode: body.action === 'verify_razorpay' ? 'checkout' : 'sync',
        actorUsername: actor.username,
        actorRole: actor.role
      });
      return jsonResponse({ success: true, ...res });
    }

    return await submitDepositRequest({
      actor,
      tierInput: body.tier,
      methodRaw: typeof body.method === 'string' ? body.method.trim() : 'RAZORPAY',
      metadataKind: 'seller_deposit'
    });
  } catch (err) {
    if (!(err instanceof HttpError) || err.status >= 500) {
      console.error('POST /api/deposits error:', err);
    }
    return errorResponse(err instanceof Error ? err.message : 'Failed to submit deposit.', err instanceof HttpError ? err.status : 500);
  }
}
