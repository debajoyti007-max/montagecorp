import { submitDepositRequest } from '../_lib/depositHelper.js';
import { enforceRateLimit } from '../_lib/rateLimit.js';
import { cancelPendingRazorpayTransaction, verifyAndFulfillRazorpayPayment } from '../_lib/razorpayFulfill.js';
import { errorResponse, handleRouteError, jsonResponse, readJsonBody, resolveSessionAccount } from '../_lib/supabase.js';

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

    const createGate = enforceRateLimit(request, {
      bucket: 'deposits_create_actor',
      keySuffix: actor.username.toLowerCase(),
      limit: 12,
      windowMs: 60_000,
      message: 'Too many deposit requests initiated. Please wait a minute before trying again.'
    });
    if (createGate.blockedResponse) return createGate.blockedResponse;

    return await submitDepositRequest({
      actor,
      tierInput: body.tier,
      methodRaw: typeof body.method === 'string' ? body.method.trim() : 'RAZORPAY',
      metadataKind: 'seller_deposit'
    });
  } catch (err) {
    return handleRouteError('POST /api/deposits', err, 'Failed to submit deposit.', 500, true);
  }
}
