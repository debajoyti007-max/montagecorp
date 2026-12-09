import crypto from 'node:crypto';
import { fulfillBuyerOrderOnce } from '../../_lib/buyerFulfill.js';
import { submitDepositRequest } from '../../_lib/depositHelper.js';
import { roundMoney, type BuyerOrderRecord } from '../../_lib/portalConfig.js';
import {
  errorResponse,
  getOriginFromRequest,
  isPaymentRefAlreadyUsed,
  jsonResponse,
  loadProducts,
  loadSystemConfig,
  mintLicenseKeys,
  readJsonBody,
  resolveSessionAccount,
  sbFetch,
  sbRpc
} from '../../_lib/supabase.js';
import { createYoupiPaymentSession, fetchYoupiPaymentStatus, loadYoupiSettings } from '../../_lib/youpi.js';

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
  status: string;
  license_key: string;
  youpi_payment_id?: string;
  youpi_status?: string;
  settlement_state?: string;
  created_at: string;
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{
      action?: 'verify' | 'reset_hwid' | 'order' | 'deposit' | 'track_order' | 'sync_youpi';
      orderId?: string;
      licenseKey?: string;
      productId?: string;
      planSlot?: string;
      buyerEmail?: string;
      method?: string;
      paymentRef?: string;
      tier?: unknown;
      utr?: string;
    }>(request);

    if (body.action === 'verify') {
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
      return submitDepositRequest({
        request,
        actor,
        tierInput: body.tier,
        methodRaw: typeof body.method === 'string' ? body.method.trim() : 'UPI',
        utrRaw: typeof body.utr === 'string' ? body.utr : '',
        metadataKind: 'buyer_deposit'
      });
    }

    if (body.action === 'order') {
      const actor = await resolveSessionAccount(request);
      if (!actor) {
        return errorResponse('Authentication required: Please sign in or register before purchasing.', 401);
      }

      const productId = typeof body.productId === 'string' ? body.productId.trim() : '';
      const planSlot = typeof body.planSlot === 'string' ? body.planSlot.trim() : '';
      const buyerEmail = (
        typeof body.buyerEmail === 'string' && body.buyerEmail.trim() ? body.buyerEmail.trim() : actor.email
      ).toLowerCase();
      const methodRaw = typeof body.method === 'string' ? body.method.trim() : 'UPI';

      if (!buyerEmail || !buyerEmail.includes('@')) {
        return errorResponse('Valid email address is required.', 400);
      }

      const [products, system, youpiCfg] = await Promise.all([
        loadProducts(),
        loadSystemConfig(),
        loadYoupiSettings()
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

      if (methodRaw === 'WALLET') {
        if (actor.role !== 'owner' && !actor.permissions.generateKeys) {
          return errorResponse('Permission denied: Wallet credit purchases are disabled on your account.', 403);
        }

        const minted = await mintLicenseKeys({
          actor,
          productId: prod.id,
          planSlot: variant.slot,
          durationId: variant.durationId,
          quantity: 1,
          devicesMax: 1,
          prefix: 'MONTAGE',
          idempotencyKey: orderId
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

        return jsonResponse({
          success: true,
          order,
          remainingBalanceUsd: minted.remainingBalanceUsd
        });
      }

      if (methodRaw === 'YOUPI_UPI') {
        if (!youpiCfg.enabled) {
          return errorResponse('Automated YouPI-PG UPI checkout is not enabled.', 400);
        }
        const origin = getOriginFromRequest(request);
        const returnUrl = origin ? `${origin}/?youpi_order=${encodeURIComponent(orderId)}` : undefined;
        const session = await createYoupiPaymentSession({
          orderId,
          amountInr,
          returnUrl,
          customer: { name: actor.username, email: buyerEmail },
          metadata: {
            kind: 'buyer_order',
            productId: prod.id,
            planSlot: variant.slot,
            buyerUsername: actor.username
          },
          idempotencyKey: orderId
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
            method: 'YouPI UPI',
            payment_ref: session.paymentId,
            youpi_payment_id: session.paymentId,
            youpi_status: session.status,
            settlement_state: 'PENDING',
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
            idem_key: `youpi_checkout:${orderId}`,
            actor_username: actor.username,
            response_json: { checkoutUrl: session.checkoutUrl, paymentId: session.paymentId }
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
          method: 'YouPI UPI',
          youpiPaymentId: session.paymentId,
          youpiStatus: session.status,
          settlementState: 'PENDING',
          checkoutUrl: session.checkoutUrl,
          status: 'PENDING',
          createdAt: nowIso
        };

        return jsonResponse({ success: true, order, checkoutUrl: session.checkoutUrl });
      }

      const paymentRef = typeof body.paymentRef === 'string' ? body.paymentRef.trim() : '';
      const method = methodRaw === 'USDT (TRC20)' ? 'USDT (TRC20)' : 'UPI';
      if (paymentRef.length < 4 || paymentRef.length > 120) {
        return errorResponse('Valid payment reference / UTR (4-120 characters) is required.', 400);
      }

      if (await isPaymentRefAlreadyUsed(paymentRef)) {
        return errorResponse('This payment reference / UTR has already been submitted.', 409);
      }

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
          method,
          payment_ref: paymentRef,
          status: 'PENDING',
          license_key: 'PENDING_REVIEW',
          created_at: nowIso,
          updated_at: nowIso
        })
      });

      const order: BuyerOrderRecord = {
        id: orderId,
        buyerUsername: actor.username,
        buyerEmail,
        key: 'PENDING_REVIEW',
        productName: prod.name,
        planDuration: variant.slot,
        amountUsd,
        amountInr,
        method,
        paymentRef,
        status: 'PENDING',
        createdAt: nowIso
      };

      return jsonResponse({ success: true, order });
    }

    if (body.action === 'sync_youpi') {
      const actor = await resolveSessionAccount(request);
      if (!actor) return errorResponse('Unauthorized: Sign in required.', 401);

      const orderId = typeof body.orderId === 'string' ? body.orderId.trim().toUpperCase() : '';
      if (!orderId) return errorResponse('Order ID is required.', 400);

      const rows = await sbFetch<BuyerOrderFullRow[]>(
        `/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(orderId)}&select=id,buyer_username,buyer_email,product_id,product_name,plan_slot,duration_id,amount_usd,supplier_cost_usd,amount_inr,method,status,license_key,youpi_payment_id,youpi_status,settlement_state,created_at&limit=1`
      );
      const ord = Array.isArray(rows) ? rows[0] : null;
      if (!ord) return errorResponse('Order not found.', 404);

      const isOwnerOrAdmin = actor.role === 'owner' || actor.role === 'admin';
      const isBuyerOwner = ord.buyer_username.trim().toLowerCase() === actor.username.toLowerCase();
      if (!isOwnerOrAdmin && !isBuyerOwner) {
        return errorResponse('Forbidden: Cannot inspect another account order.', 403);
      }

      if (!ord.youpi_payment_id) {
        return errorResponse('This order does not use a YouPI-PG session.', 400);
      }

      const [details, youpiCfg] = await Promise.all([
        fetchYoupiPaymentStatus(ord.youpi_payment_id),
        loadYoupiSettings()
      ]);

      const nextStatus = String(details.status || ord.youpi_status || '').toUpperCase();
      const nextSettlement = String(details.settlementState || ord.settlement_state || '').toUpperCase();
      const shouldFulfill =
        ord.status === 'PENDING' &&
        (nextSettlement === 'RECONCILED' ||
          nextStatus === 'RECONCILED' ||
          (nextStatus === 'OBSERVED_SUCCESS' && youpiCfg.autoFulfillOnObserved));

      let currentOrderStatus = ord.status;
      let currentKey = ord.license_key;

      await sbFetch(`/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(ord.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          youpi_status: nextStatus,
          settlement_state: nextSettlement,
          updated_at: new Date().toISOString()
        })
      });

      if (shouldFulfill) {
        const res = await fulfillBuyerOrderOnce(ord);
        if (res.fulfilled && res.licenseKey) {
          currentOrderStatus = 'COMPLETED';
          currentKey = res.licenseKey;
        }
      }

      return jsonResponse({
        success: true,
        order: {
          id: ord.id,
          buyerUsername: ord.buyer_username,
          buyerEmail: ord.buyer_email,
          key: currentKey,
          productName: ord.product_name,
          planDuration: ord.plan_slot,
          amountUsd: roundMoney(Number(ord.amount_usd) || 0),
          amountInr: roundMoney(Number(ord.amount_inr) || 0),
          method: ord.method,
          youpiPaymentId: ord.youpi_payment_id,
          youpiStatus: nextStatus,
          settlementState: nextSettlement,
          checkoutUrl: typeof details.checkoutUrl === 'string' ? details.checkoutUrl : undefined,
          status: currentOrderStatus,
          createdAt: ord.created_at
        }
      });
    }

    if (body.action === 'track_order') {
      const orderId = typeof body.orderId === 'string' ? body.orderId.trim().toUpperCase() : '';
      const buyerEmail = typeof body.buyerEmail === 'string' ? body.buyerEmail.trim().toLowerCase() : '';
      if (!orderId || !buyerEmail || !buyerEmail.includes('@')) {
        return errorResponse('Valid Order ID and checkout email address are required.', 400);
      }

      const rows = await sbFetch<BuyerOrderFullRow[]>(
        `/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(orderId)}&select=id,buyer_username,buyer_email,product_name,plan_slot,amount_usd,amount_inr,method,status,license_key,youpi_payment_id,youpi_status,settlement_state,created_at&limit=1`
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
        youpiPaymentId: ord.youpi_payment_id || '',
        youpiStatus: ord.youpi_status || '',
        settlementState: ord.settlement_state || '',
        status: (ord.status as BuyerOrderRecord['status']) || 'PENDING',
        createdAt: ord.created_at
      };

      return jsonResponse({ success: true, order: tracked });
    }

    return errorResponse('Unsupported buyer action.', 400);
  } catch (err) {
    console.error('POST /api/buyer/public error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Request failed.', 500);
  }
}
