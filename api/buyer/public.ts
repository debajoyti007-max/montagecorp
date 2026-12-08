import crypto from 'node:crypto';
import type { BuyerOrderRecord } from '../_lib/portalConfig.js';
import {
  errorResponse,
  getBuyerOrders,
  getSysConfig,
  jsonResponse,
  loadPortalCatalogAndSettings,
  readJsonBody,
  sbFetch,
  setSysConfig
} from '../_lib/supabase.js';

interface PublicLicenseRow {
  license_key: string;
  game: string;
  plan_duration: string;
  devices_used: number;
  devices_max: number;
  device_hwid: string | null;
  status: string;
  expires_at: string | null;
  is_paused?: boolean;
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{
      action?: 'verify' | 'reset_hwid' | 'order';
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

      const [{ products, system }, rows] = await Promise.all([
        loadPortalCatalogAndSettings(),
        sbFetch<PublicLicenseRow[]>(
          `/rest/v1/rymon_licenses?license_key=eq.${encodeURIComponent(cleanKey)}&select=license_key,game,plan_duration,devices_used,devices_max,device_hwid,status,expires_at,is_paused&limit=1`
        )
      ]);

      const lic = Array.isArray(rows) ? rows[0] : null;
      if (!lic) {
        return errorResponse('License key not found.', 404);
      }

      const rawStatus = String(lic.status || 'WAITING').toUpperCase();
      const status = rawStatus === 'BANNED' ? 'BANNED' : lic.is_paused ? 'PAUSED' : rawStatus;
      const isExpired = Boolean(lic.expires_at && new Date(lic.expires_at).getTime() <= Date.now());
      const valid = status !== 'BANNED' && !isExpired;
      const matchedProduct = products.find((p) => p.name.toLowerCase() === (lic.game || '').toLowerCase());

      return jsonResponse({
        success: true,
        valid,
        key: lic.license_key,
        game: lic.game,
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

      const { system } = await loadPortalCatalogAndSettings();
      if (!system.allowBuyerSelfHwidReset) {
        return errorResponse('Buyer self-HWID reset is disabled by administrator.', 403);
      }

      const rows = await sbFetch<PublicLicenseRow[]>(
        `/rest/v1/rymon_licenses?license_key=eq.${encodeURIComponent(cleanKey)}&select=license_key,status,expires_at,is_paused,device_hwid&limit=1`
      );
      const lic = Array.isArray(rows) ? rows[0] : null;
      if (!lic) return errorResponse('License key not found.', 404);
      if (String(lic.status).toUpperCase() === 'BANNED') {
        return errorResponse('Cannot reset HWID on a BANNED key.', 403);
      }
      if (lic.expires_at && new Date(lic.expires_at).getTime() <= Date.now()) {
        return errorResponse('Cannot reset HWID on an EXPIRED key.', 400);
      }

      const logMap = await getSysConfig<Record<string, number[]>>('hwid_reset_daily_log', {});
      const nowMs = Date.now();
      const recent = (Array.isArray(logMap?.[cleanKey]) ? logMap[cleanKey] : []).filter(
        (ts) => typeof ts === 'number' && nowMs - ts < 86_400_000
      );
      if (recent.length >= 2) {
        return errorResponse('Daily self-reset limit reached (2/2 today). Contact your seller.', 429);
      }

      recent.push(nowMs);
      await setSysConfig('hwid_reset_daily_log', { ...(logMap ?? {}), [cleanKey]: recent });

      const nextStatus = lic.is_paused ? 'PAUSED' : lic.expires_at ? 'ACTIVE' : 'WAITING';
      await sbFetch(`/rest/v1/rymon_licenses?license_key=eq.${encodeURIComponent(cleanKey)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          device_hwid: '',
          devices_used: 0,
          status: nextStatus,
          updated_at: new Date().toISOString()
        })
      });

      await sbFetch('/rest/v1/rymon_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: 'Buyer Self HWID Reset',
          event_type: 'HWID_RESET',
          details: `Device binding cleared by buyer for ${cleanKey}`,
          actor_username: 'buyer_portal',
          status: 'SUCCESS'
        })
      }).catch((err) => console.error('Buyer reset activity log warning:', err));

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

      const { products } = await loadPortalCatalogAndSettings();
      const prod = products.find(
        (p) => p.status === 'ACTIVE' && (p.id.toLowerCase() === productId.toLowerCase() || p.name.toLowerCase() === productId.toLowerCase())
      );
      if (!prod) return errorResponse('Selected product is unavailable.', 404);

      const variant = prod.variants.find((v) => v.slot.toLowerCase() === planSlot.toLowerCase());
      if (!variant) return errorResponse('Invalid plan variant selected.', 400);

      const existingRef = await sbFetch<{ id: string }[]>(
        `/rest/v1/rymon_payments?order_id=eq.${encodeURIComponent(paymentRef)}&select=id&limit=1`
      );
      if (Array.isArray(existingRef) && existingRef.length > 0) {
        return errorResponse('This payment reference has already been submitted.', 409);
      }

      const orderId = `MC_ORD_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      const nowIso = new Date().toISOString();

      await sbFetch('/rest/v1/rymon_payments', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          payment_id: orderId,
          order_id: paymentRef,
          signature: `buyer_order:${prod.id}`,
          username: 'buyer_store',
          amount: variant.priceInr,
          currency: method === 'UPI' ? 'INR' : 'USDT',
          status: 'PENDING',
          actor_email: buyerEmail,
          metadata: {
            type: 'buyer_order',
            productId: prod.id,
            game: prod.name,
            planSlot: variant.slot,
            payableInr: variant.priceInr,
            buyerEmail,
            method,
            utr: paymentRef
          }
        })
      });

      const order: BuyerOrderRecord = {
        id: orderId,
        buyerEmail,
        key: 'PENDING_REVIEW',
        game: prod.name,
        planDuration: variant.slot,
        amountInr: variant.priceInr,
        method,
        createdAt: nowIso
      };

      const orders = await getBuyerOrders();
      await setSysConfig('montage_buyer_orders', [order, ...orders].slice(0, 200));

      return jsonResponse({ success: true, order });
    }

    return errorResponse('Unsupported buyer action.', 400);
  } catch (err) {
    console.error('POST /api/buyer/public error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Request failed.', 500);
  }
}
