import crypto from 'node:crypto';
import { submitDepositRequest } from '../../_lib/depositHelper.js';
import { roundMoney, type BuyerOrderRecord } from '../../_lib/portalConfig.js';
import { enforceRateLimit } from '../../_lib/rateLimit.js';
import { createRazorpayOrder, loadRazorpaySettings } from '../../_lib/razorpay.js';
import { cancelPendingRazorpayTransaction, verifyAndFulfillRazorpayPayment } from '../../_lib/razorpayFulfill.js';
import {
  errorResponse,
  handleRouteError,
  jsonResponse,
  loadProducts,
  loadSystemConfig,
  mintLicenseKeys,
  readJsonBody,
  resolveSessionAccount,
  sbFetch,
  sbRpc
} from '../../_lib/supabase.js';

interface PublicLicenseRow {
  license_key: string;
  product_name: string;
  plan_duration: string;
  devices_used: number;
  devices_max: number;
  device_hwid: string;
  status: string;
  expires_at: string | null;
  is_paused: boolean;
}

interface BuyerOrderFullRow {
  id: string;
  buyer_username: string;
  buyer_email: string;
  product_id: string;
  product_name: string;
  plan_slot: string;
  duration_id?: number;
  amount_usd: number | string;
  supplier_cost_usd?: number | string;
  amount_inr: number | string;
  method: string;
  payment_ref?: string;
  status: string;
  license_key: string;
  created_at: string;
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{
      action?: 'verify' | 'reset_hwid' | 'order' | 'deposit' | 'verify_razorpay' | 'sync_razorpay' | 'cancel_razorpay' | 'track_order';
      orderId?: string;
      licenseKey?: string;
      productId?: string;
      planSlot?: string;
      buyerEmail?: string;
      method?: string;
      idempotencyKey?: string;
      tier?: unknown;
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
      razorpayOrderId?: string;
    }>(request);

    if (body.action === 'verify') {
      const verifyGate = enforceRateLimit(request, {
        bucket: 'buyer_verify_key',
        limit: 20,
        windowMs: 60_000,
        message: 'Too many license checks. Please wait a minute and try again.'
      });
      if (verifyGate.blockedResponse) return verifyGate.blockedResponse;

      const cleanKey = typeof body.licenseKey === 'string' ? body.licenseKey.trim().toUpperCase() : '';
      if (!cleanKey) return errorResponse('License key is required.', 400);

      const [products, system, rows] = await Promise.all([
        loadProducts(),
        loadSystemConfig(),
        sbFetch<PublicLicenseRow[]>(
          `/rest/v1/montage_licenses?license_key=eq.${encodeURIComponent(cleanKey)}&select=license_key,product_name,plan_duration,devices_used,devices_max,device_hwid,status,expires_at,is_paused&limit=1`
        )
      ]);

      const lic = Array.isArray(rows) ? rows[0] : null;
      if (!lic) {
        return errorResponse('License key not found.', 404);
      }

      const status = lic.status === 'BANNED' ? 'BANNED' : lic.is_paused ? 'PAUSED' : lic.status;
      const isExpired = Boolean(lic.expires_at && new Date(lic.expires_at).getTime() <= Date.now());
      const valid = status !== 'BANNED' && !isExpired;
      const matchedProduct = products.find((p) => p.name.toLowerCase() === lic.product_name.toLowerCase());

      return jsonResponse({
        success: true,
        valid,
        key: lic.license_key,
        productName: lic.product_name,
        plan: lic.plan_duration,
        status: isExpired && status !== 'BANNED' ? 'EXPIRED' : status,
        expiresAt: lic.expires_at ?? null,
        devicesUsed: Number(lic.devices_used) || 0,
        devicesMax: Number(lic.devices_max) || 1,
        hwidBound: Boolean(lic.device_hwid && lic.device_hwid.trim() !== ''),
        downloadUrl: matchedProduct?.downloadUrl || '',
        allowSelfReset: system.allowBuyerSelfHwidReset && status !== 'BANNED' && !isExpired
      });
    }

    if (body.action === 'reset_hwid') {
      const cleanKey = typeof body.licenseKey === 'string' ? body.licenseKey.trim().toUpperCase() : '';
      if (!cleanKey) return errorResponse('License key is required.', 400);

      const hwidGate = enforceRateLimit(request, {
        bucket: 'buyer_reset_hwid',
        keySuffix: cleanKey,
        scope: 'ip+key',
        limit: 6,
        windowMs: 5 * 60_000,
        message: 'Too many HWID reset requests for this key. Please wait a few minutes.'
      });
      if (hwidGate.blockedResponse) return hwidGate.blockedResponse;

      const [system, optionalActor] = await Promise.all([loadSystemConfig(), resolveSessionAccount(request)]);
      if (!system.allowBuyerSelfHwidReset) {
        return errorResponse('Buyer self-HWID reset is disabled by administrator.', 403);
      }
      if (optionalActor && optionalActor.role === 'buyer' && !optionalActor.permissions.deviceReset) {
        return errorResponse('HWID self-reset permission is disabled on your account.', 403);
      }

      const res = await sbRpc<{ success?: boolean; code?: number; error?: string }>('rpc_montage_buyer_self_reset', {
        p_license_key: cleanKey
      });
      if (!res?.success) {
        return errorResponse(res?.error || 'HWID reset failed.', res?.code || 400);
      }
      return jsonResponse({ success: true });
    }

    if (body.action === 'deposit') {
      const actor = await resolveSessionAccount(request);
      if (!actor) {
        return errorResponse('Unauthorized: Please sign in to add wallet credits.', 401);
      }
      if (actor.role !== 'owner' && !actor.permissions.addBalance && !actor.permissions.deposits) {
        return errorResponse('Permission denied: Adding wallet credits is disabled on your account.', 403);
      }
      const depGate = enforceRateLimit(request, {
        bucket: 'buyer_deposit_create',
        keySuffix: actor.username.toLowerCase(),
        limit: 15,
        windowMs: 60_000,
        message: 'Too many wallet top-ups initiated. Please wait a moment and try again.'
      });
      if (depGate.blockedResponse) return depGate.blockedResponse;
      return await submitDepositRequest({
        actor,
        tierInput: body.tier,
        methodRaw: typeof body.method === 'string' ? body.method.trim() : 'RAZORPAY',
        metadataKind: 'buyer_deposit'
      });
    }

    if (body.action === 'cancel_razorpay') {
      const actor = await resolveSessionAccount(request);
      if (!actor) return errorResponse('Unauthorized: Sign in required.', 401);
      const cancelRes = await cancelPendingRazorpayTransaction({
        razorpayOrderId: body.razorpay_order_id || body.razorpayOrderId,
        orderId: body.orderId,
        actorUsername: actor.username,
        actorRole: actor.role
      });
      return jsonResponse({ success: true, ...cancelRes });
    }

    if (body.action === 'verify_razorpay' || body.action === 'sync_razorpay') {
      const actor = await resolveSessionAccount(request);
      if (!actor) return errorResponse('Unauthorized: Sign in required.', 401);

      let rzpOrderId = (body.razorpay_order_id || body.razorpayOrderId || '').trim();
      if (!rzpOrderId && body.orderId) {
        const cleanOrderId = body.orderId.trim().toUpperCase();
        const rows = await sbFetch<BuyerOrderFullRow[]>(
          `/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(cleanOrderId)}&select=id,buyer_username,payment_ref,method,status&limit=1`
        );
        const ord = Array.isArray(rows) ? rows[0] : null;
        if (!ord) return errorResponse('Order not found.', 404);
        const isPriv = actor.role === 'owner';
        if (!isPriv && ord.buyer_username.trim().toLowerCase() !== actor.username.toLowerCase()) {
          return errorResponse('Forbidden: Cannot inspect another account order.', 403);
        }
        if (ord.status === 'COMPLETED') {
          const full = await sbFetch<BuyerOrderFullRow[]>(
            `/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(cleanOrderId)}&select=id,buyer_username,buyer_email,product_name,plan_slot,amount_usd,amount_inr,method,payment_ref,status,license_key,created_at&limit=1`
          );
          const f = full?.[0];
          if (f) {
            return jsonResponse({
              success: true,
              fulfilled: true,
              kind: 'buyer_order',
              order: {
                id: f.id,
                buyerUsername: f.buyer_username,
                buyerEmail: f.buyer_email,
                key: f.license_key,
                productName: f.product_name,
                planDuration: f.plan_slot,
                amountUsd: roundMoney(Number(f.amount_usd) || 0),
                amountInr: roundMoney(Number(f.amount_inr) || 0),
                method: f.method,
                paymentRef: f.payment_ref || '',
                status: 'COMPLETED',
                createdAt: f.created_at
              }
            });
          }
        }
        rzpOrderId = (ord.payment_ref || '').trim();
      }

      if (!rzpOrderId) {
        return errorResponse('Razorpay order ID is required.', 400);
      }

      const res = await verifyAndFulfillRazorpayPayment({
        razorpayOrderId: rzpOrderId,
        razorpayPaymentId: body.razorpay_payment_id,
        signature: body.razorpay_signature,
        verifyMode: body.action === 'verify_razorpay' ? 'checkout' : 'sync',
        actorUsername: actor.username,
        actorRole: actor.role
      });

      return jsonResponse({ success: true, ...res });
    }

    if (body.action === 'order') {
      const actor = await resolveSessionAccount(request);
      if (!actor) {
        return errorResponse('Authentication required: Please sign in or register before purchasing.', 401);
      }
      const orderGate = enforceRateLimit(request, {
        bucket: 'buyer_order_create',
        keySuffix: actor.username.toLowerCase(),
        limit: 20,
        windowMs: 60_000,
        message: 'Too many orders initiated. Please wait a moment and try again.'
      });
      if (orderGate.blockedResponse) return orderGate.blockedResponse;

      const productId = typeof body.productId === 'string' ? body.productId.trim() : '';
      const planSlot = typeof body.planSlot === 'string' ? body.planSlot.trim() : '';
      const buyerEmail = (
        typeof body.buyerEmail === 'string' && body.buyerEmail.trim() ? body.buyerEmail.trim() : actor.email
      ).toLowerCase();
      const methodRaw = typeof body.method === 'string' ? body.method.trim() : 'RAZORPAY';

      if (!buyerEmail || !buyerEmail.includes('@')) {
        return errorResponse('Valid email address is required.', 400);
      }

      if (methodRaw !== 'WALLET' && methodRaw !== 'RAZORPAY') {
        return errorResponse('Razorpay and Wallet Credits are the only supported checkout methods.', 400);
      }

      const cleanIdem =
        typeof body.idempotencyKey === 'string'
          ? body.idempotencyKey.trim().replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 80)
          : '';
      const buyerOrderIdemKey = cleanIdem ? `buyer_ord:${actor.username.toLowerCase()}:${cleanIdem}` : '';

      const [products, system, rzpCfg] = await Promise.all([
        loadProducts(),
        loadSystemConfig(),
        loadRazorpaySettings()
      ]);

      const prod = products.find(
        (p) =>
          p.status === 'ACTIVE' &&
          (p.id.toLowerCase() === productId.toLowerCase() || p.name.toLowerCase() === productId.toLowerCase())
      );
      if (!prod) return errorResponse('Selected product is unavailable.', 404);

      const variant = prod.variants.find((v) => v.slot.toLowerCase() === planSlot.toLowerCase());
      if (!variant) return errorResponse('Invalid plan variant selected.', 400);

      if (actor.role !== 'owner' && actor.allowedProducts.length > 0 && !actor.allowedProducts.includes(prod.id)) {
        return errorResponse('This product is restricted on your account.', 403);
      }

      if (variant.durationId !== undefined && !variant.isCustom && (variant.stock ?? 0) < 1) {
        return errorResponse('Selected duration is currently out of stock.', 409);
      }

      const orderId = `MC_ORD_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      const discountPct = actor.role === 'owner' ? 0 : Math.min(90, Math.max(0, actor.discountPercent ?? 0));
      const amountUsd =
        actor.role === 'owner'
          ? 0
          : roundMoney(variant.priceUsd * ((100 - discountPct) / 100));
      const amountInr = amountUsd > 0 ? Math.max(1, roundMoney(amountUsd * Math.max(1, system.usdtToInrRate))) : 0;
      const supplierCostUsd = roundMoney(variant.supplierPriceUsd ?? 0);
      const nowIso = new Date().toISOString();

      if (methodRaw === 'WALLET' && actor.role !== 'owner' && !actor.permissions.generateKeys) {
        return errorResponse('Permission denied: Wallet credit purchases are disabled on your account.', 403);
      }
      if (methodRaw === 'RAZORPAY') {
        if (!rzpCfg.enabled) {
          return errorResponse('Razorpay payment gateway is not enabled yet.', 400);
        }
        if (amountInr < 1) {
          return errorResponse('Use Wallet Credits for $0 orders.', 400);
        }
      }

      let reservedOrderIdem = false;
      if (buyerOrderIdemKey) {
        try {
          await sbFetch('/rest/v1/montage_idempotency', {
            method: 'POST',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({
              idem_key: buyerOrderIdemKey,
              actor_username: actor.username,
              response_json: { status: 'IN_PROGRESS', createdAt: nowIso }
            })
          });
          reservedOrderIdem = true;
        } catch {
          const existingIdem = await sbFetch<{ response_json?: Record<string, unknown>; created_at?: string }[]>(
            `/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(buyerOrderIdemKey)}&select=response_json,created_at&limit=1`
          );
          const rec = Array.isArray(existingIdem) ? existingIdem[0] : null;
          const saved = rec?.response_json;
          if (saved && saved.success === true && saved.order) {
            return jsonResponse({ ...saved, idempotent: true });
          }
          const ageMs = rec?.created_at ? Date.now() - new Date(rec.created_at).getTime() : 0;
          if (saved?.status === 'IN_PROGRESS' && ageMs >= 0 && ageMs < 2 * 60_000) {
            return errorResponse('Order with this idempotency key is already in progress.', 409);
          }
          await sbFetch(`/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(buyerOrderIdemKey)}`, {
            method: 'PATCH',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({
              response_json: { status: 'IN_PROGRESS', createdAt: nowIso },
              created_at: nowIso
            })
          });
          reservedOrderIdem = true;
        }
      }

      try {
        if (methodRaw === 'WALLET') {
          const minted = await mintLicenseKeys({
            actor,
            productId: prod.id,
            planSlot: variant.slot,
            durationId: variant.durationId,
            quantity: 1,
            devicesMax: 1,
            prefix: 'MONTAGE',
            idempotencyKey: buyerOrderIdemKey || orderId
          });

          const issuedKey = minted.keys[0] || '';
          const paidUsd = roundMoney(minted.totalCostUsd);
          const paidInr = paidUsd > 0 ? Math.max(1, roundMoney(paidUsd * Math.max(1, system.usdtToInrRate))) : 0;

          await sbFetch('/rest/v1/montage_buyer_orders', {
            method: 'POST',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({
              id: orderId,
              buyer_username: actor.username,
              buyer_email: buyerEmail,
              product_id: prod.id,
              product_name: prod.name,
              plan_slot: variant.slot,
              plan_days: variant.days,
              duration_id: variant.durationId ?? 0,
              supplier_cost_usd: roundMoney(minted.supplierCostUsd),
              amount_usd: paidUsd,
              amount_inr: paidInr,
              method: 'Wallet Credits',
              payment_ref: issuedKey || orderId,
              status: 'COMPLETED',
              license_key: issuedKey,
              created_at: nowIso,
              updated_at: nowIso
            })
          });

          const order: BuyerOrderRecord = {
            id: orderId,
            buyerUsername: actor.username,
            buyerEmail,
            key: issuedKey,
            productName: prod.name,
            planDuration: variant.slot,
            amountUsd: paidUsd,
            amountInr: paidInr,
            method: 'Wallet Credits',
            paymentRef: issuedKey || orderId,
            status: 'COMPLETED',
            createdAt: nowIso
          };

          const walletPayload = {
            success: true,
            order,
            remainingBalanceUsd: minted.remainingBalanceUsd
          };
          if (buyerOrderIdemKey) {
            await sbFetch('/rest/v1/montage_idempotency?on_conflict=idem_key', {
              method: 'POST',
              headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
              body: JSON.stringify({
                idem_key: buyerOrderIdemKey,
                actor_username: actor.username,
                response_json: walletPayload
              })
            }).catch(() => {});
          }
          return jsonResponse(walletPayload);
        }

        const rzpOrder = await createRazorpayOrder({
          receipt: orderId,
          amountInr,
          notes: {
            kind: 'buyer_order',
            internal_id: orderId,
            product_id: prod.id,
            plan_slot: variant.slot,
            username: actor.username
          }
        });

        await sbFetch('/rest/v1/montage_buyer_orders', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            id: orderId,
            buyer_username: actor.username,
            buyer_email: buyerEmail,
            product_id: prod.id,
            product_name: prod.name,
            plan_slot: variant.slot,
            plan_days: variant.days,
            duration_id: variant.durationId ?? 0,
            supplier_cost_usd: supplierCostUsd,
            amount_usd: amountUsd,
            amount_inr: amountInr,
            method: 'Razorpay',
            payment_ref: rzpOrder.razorpayOrderId,
            status: 'PENDING',
            license_key: 'PENDING_REVIEW',
            created_at: nowIso,
            updated_at: nowIso
          })
        });

        await sbFetch('/rest/v1/montage_idempotency?on_conflict=idem_key', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({
            idem_key: `rzp_order:${rzpOrder.razorpayOrderId}`,
            actor_username: actor.username,
            response_json: {
              kind: 'buyer_order',
              internalId: orderId,
              amountPaise: rzpOrder.amountPaise,
              username: actor.username
            }
          })
        }).catch(() => {});

        const order: BuyerOrderRecord = {
          id: orderId,
          buyerUsername: actor.username,
          buyerEmail,
          key: 'PENDING_REVIEW',
          productName: prod.name,
          planDuration: variant.slot,
          amountUsd,
          amountInr,
          method: 'Razorpay',
          paymentRef: rzpOrder.razorpayOrderId,
          razorpayOrderId: rzpOrder.razorpayOrderId,
          status: 'PENDING',
          createdAt: nowIso
        };

        const rzpResponsePayload = {
          success: true,
          order,
          razorpay: {
            keyId: rzpOrder.keyId,
            orderId: rzpOrder.razorpayOrderId,
            amountPaise: rzpOrder.amountPaise,
            currency: rzpOrder.currency,
            name: system.brandName || 'MONTAGE CORPORATION',
            description: `${prod.name} · ${variant.slot}`,
            receiptId: orderId,
            prefill: {
              name: actor.username,
              email: buyerEmail
            }
          }
        };
        if (buyerOrderIdemKey) {
          await sbFetch('/rest/v1/montage_idempotency?on_conflict=idem_key', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify({
              idem_key: buyerOrderIdemKey,
              actor_username: actor.username,
              response_json: rzpResponsePayload
            })
          }).catch(() => {});
        }
        return jsonResponse(rzpResponsePayload);
      } catch (ordErr) {
        if (reservedOrderIdem && buyerOrderIdemKey) {
          await sbFetch(`/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(buyerOrderIdemKey)}`, {
            method: 'DELETE',
            headers: { Prefer: 'return=minimal' }
          }).catch(() => {});
        }
        throw ordErr;
      }
    }

    if (body.action === 'track_order') {
      const trackGate = enforceRateLimit(request, {
        bucket: 'buyer_track_order',
        limit: 12,
        windowMs: 5 * 60_000,
        message: 'Too many order lookup attempts. Please wait a few minutes before retrying.'
      });
      if (trackGate.blockedResponse) return trackGate.blockedResponse;

      const orderId = typeof body.orderId === 'string' ? body.orderId.trim().toUpperCase() : '';
      const buyerEmail = typeof body.buyerEmail === 'string' ? body.buyerEmail.trim().toLowerCase() : '';
      if (!orderId || !buyerEmail || !buyerEmail.includes('@')) {
        return errorResponse('Valid Order ID and checkout email address are required.', 400);
      }

      const rows = await sbFetch<BuyerOrderFullRow[]>(
        `/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(orderId)}&select=id,buyer_username,buyer_email,product_name,plan_slot,amount_usd,amount_inr,method,payment_ref,status,license_key,created_at&limit=1`
      );

      const ord = Array.isArray(rows) ? rows[0] : null;
      if (!ord || ord.buyer_email.trim().toLowerCase() !== buyerEmail) {
        return errorResponse('No matching order found for that Order ID and email.', 404);
      }

      const tracked: BuyerOrderRecord = {
        id: ord.id,
        buyerEmail: ord.buyer_email,
        key: ord.license_key,
        productName: ord.product_name,
        planDuration: ord.plan_slot,
        amountUsd: roundMoney(Number(ord.amount_usd) || 0),
        amountInr: roundMoney(Number(ord.amount_inr) || 0),
        method: ord.method,
        paymentRef: ord.payment_ref || '',
        status: (ord.status as BuyerOrderRecord['status']) || 'PENDING',
        createdAt: ord.created_at
      };

      return jsonResponse({ success: true, order: tracked });
    }

    return errorResponse('Unsupported buyer action.', 400);
  } catch (err) {
    return handleRouteError('POST /api/buyer/public', err, 'Request failed.', 500, true);
  }
}
