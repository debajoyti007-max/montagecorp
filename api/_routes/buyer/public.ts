import crypto from 'node:crypto';
import { roundMoney, type BuyerOrderRecord } from '../../_lib/portalConfig.js';
import {
  errorResponse,
  jsonResponse,
  loadProducts,
  loadSystemConfig,
  readJsonBody,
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

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{
      action?: 'verify' | 'reset_hwid' | 'order' | 'track_order';
      orderId?: string;
      licenseKey?: string;
      productId?: string;
      planSlot?: string;
      buyerEmail?: string;
      method?: string;
      paymentRef?: string;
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

      const system = await loadSystemConfig();
      if (!system.allowBuyerSelfHwidReset) {
        return errorResponse('Buyer self-HWID reset is disabled by administrator.', 403);
      }

      const res = await sbRpc<{ success?: boolean; code?: number; error?: string }>('rpc_montage_buyer_self_reset', {
        p_license_key: cleanKey
      });
      if (!res?.success) {
        return errorResponse(res?.error || 'HWID reset failed.', res?.code || 400);
      }
      return jsonResponse({ success: true });
    }

    if (body.action === 'order') {
      const productId = typeof body.productId === 'string' ? body.productId.trim() : '';
      const planSlot = typeof body.planSlot === 'string' ? body.planSlot.trim() : '';
      const buyerEmail = typeof body.buyerEmail === 'string' ? body.buyerEmail.trim() : '';
      const paymentRef = typeof body.paymentRef === 'string' ? body.paymentRef.trim() : '';
      const method = body.method === 'USDT (TRC20)' ? 'USDT (TRC20)' : 'UPI';

      if (!buyerEmail || !buyerEmail.includes('@')) {
        return errorResponse('Valid email address is required.', 400);
      }
      if (paymentRef.length < 4 || paymentRef.length > 120) {
        return errorResponse('Valid payment reference / UTR (4-120 characters) is required.', 400);
      }

      const [products, system] = await Promise.all([loadProducts(), loadSystemConfig()]);
      const prod = products.find(
        (p) => p.status === 'ACTIVE' && (p.id.toLowerCase() === productId.toLowerCase() || p.name.toLowerCase() === productId.toLowerCase())
      );
      if (!prod) return errorResponse('Selected product is unavailable.', 404);

      const variant = prod.variants.find((v) => v.slot.toLowerCase() === planSlot.toLowerCase());
      if (!variant) return errorResponse('Invalid plan variant selected.', 400);

      if (variant.durationId !== undefined && !variant.isCustom && (variant.stock ?? 0) < 1) {
        return errorResponse('Selected duration is currently out of stock.', 409);
      }

      const existingRef = await sbFetch<{ id: string }[]>(
        `/rest/v1/montage_buyer_orders?payment_ref=eq.${encodeURIComponent(paymentRef)}&select=id&limit=1`
      );
      if (Array.isArray(existingRef) && existingRef.length > 0) {
        return errorResponse('This payment reference has already been submitted.', 409);
      }

      const orderId = `MC_ORD_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      const amountUsd = roundMoney(variant.priceUsd);
      const amountInr = roundMoney(variant.priceUsd * Math.max(1, system.usdtToInrRate));
      const supplierCostUsd = roundMoney(variant.supplierPriceUsd ?? 0);
      const nowIso = new Date().toISOString();

      await sbFetch('/rest/v1/montage_buyer_orders', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          id: orderId,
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
        buyerEmail,
        key: 'PENDING_REVIEW',
        productName: prod.name,
        planDuration: variant.slot,
        amountUsd,
        amountInr,
        method,
        status: 'PENDING',
        createdAt: nowIso
      };

      return jsonResponse({ success: true, order });
    }

    if (body.action === 'track_order') {
      const orderId = typeof body.orderId === 'string' ? body.orderId.trim().toUpperCase() : '';
      const buyerEmail = typeof body.buyerEmail === 'string' ? body.buyerEmail.trim().toLowerCase() : '';
      if (!orderId || !buyerEmail || !buyerEmail.includes('@')) {
        return errorResponse('Valid Order ID and checkout email address are required.', 400);
      }

      const rows = await sbFetch<
        {
          id: string;
          buyer_email: string;
          product_name: string;
          plan_slot: string;
          amount_usd: number | string;
          amount_inr: number | string;
          method: string;
          status: string;
          license_key: string;
          created_at: string;
        }[]
      >(
        `/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(orderId)}&select=id,buyer_email,product_name,plan_slot,amount_usd,amount_inr,method,status,license_key,created_at&limit=1`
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
