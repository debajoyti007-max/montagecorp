import crypto from 'node:crypto';
import { isUnlimitedStock, roundMoney, type BuyerOrderRecord } from '../../_lib/portalConfig.js';
import { enforceRateLimit } from '../../_lib/rateLimit.js';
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
      action?: 'verify' | 'reset_hwid' | 'order' | 'deposit' | 'track_order';
      orderId?: string;
      licenseKey?: string;
      productId?: string;
      planSlot?: string;
      buyerEmail?: string;
      method?: string;
      idempotencyKey?: string;
      tier?: unknown;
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
      return errorResponse(
        'External deposit payment gateway is not configured yet. Contact the Owner to add wallet credits manually.',
        503
      );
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
      const methodRaw = typeof body.method === 'string' ? body.method.trim().toUpperCase() : 'WALLET';

      if (!buyerEmail || !buyerEmail.includes('@')) {
        return errorResponse('Valid email address is required.', 400);
      }

      if (methodRaw !== 'WALLET') {
        return errorResponse('External payment gateway is not configured yet. Please complete checkout with Wallet Credits.', 400);
      }

      const cleanIdem =
        typeof body.idempotencyKey === 'string'
          ? body.idempotencyKey.trim().replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 80)
          : '';
      const buyerOrderIdemKey = cleanIdem ? `buyer_ord:${actor.username.toLowerCase()}:${cleanIdem}` : '';

      const [products, system] = await Promise.all([loadProducts(), loadSystemConfig()]);

      let prod = products.find(
        (p) =>
          p.status === 'ACTIVE' &&
          (p.id.toLowerCase() === productId.toLowerCase() || p.name.toLowerCase() === productId.toLowerCase())
      );
      if (!prod) return errorResponse('Selected product is unavailable.', 404);

      let variant = prod.variants.find((v) => v.slot.toLowerCase() === planSlot.toLowerCase());
      if (!variant) return errorResponse('Invalid plan variant selected.', 400);

      if (actor.role !== 'owner' && actor.allowedProducts.length > 0 && !actor.allowedProducts.includes(prod.id)) {
        return errorResponse('This product is restricted on your account.', 403);
      }

      if (
        variant.durationId !== undefined &&
        !variant.isCustom &&
        !isUnlimitedStock(variant.stock) &&
        (variant.stock ?? 0) < 1
      ) {
        const freshProducts = await loadProducts(true);
        const freshProd = freshProducts.find((p) => p.id === prod?.id);
        const freshVar = freshProd?.variants.find((v) => v.slot.toLowerCase() === planSlot.toLowerCase());
        if (freshProd && freshVar) {
          prod = freshProd;
          variant = freshVar;
        }
        if (
          variant.durationId !== undefined &&
          !variant.isCustom &&
          !isUnlimitedStock(variant.stock) &&
          (variant.stock ?? 0) < 1
        ) {
          return errorResponse('Selected duration is currently out of stock.', 409);
        }
      }

      const orderId = `MC_ORD_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      const nowIso = new Date().toISOString();

      if (actor.role !== 'owner' && !actor.permissions.generateKeys) {
        return errorResponse('Permission denied: Wallet credit purchases are disabled on your account.', 403);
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
