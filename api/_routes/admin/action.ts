import { fulfillBuyerOrderOnce } from '../../_lib/buyerFulfill.js';
import {
  normalizePlatform,
  normalizeProductVariants,
  roundMoney,
  type ProductItem,
  type SystemConfig
} from '../../_lib/portalConfig.js';
import { enforceRateLimit } from '../../_lib/rateLimit.js';
import { saveRazorpaySettings } from '../../_lib/razorpay.js';
import { cancelPendingRazorpayTransaction, verifyAndFulfillRazorpayPayment } from '../../_lib/razorpayFulfill.js';
import {
  saveSupplierSettings,
  syncSupplierCatalogToDb
} from '../../_lib/supplier.js';
import {
  errorResponse,
  handleRouteError,
  invalidateConfigCache,
  invalidateProductsCache,
  jsonResponse,
  loadProducts,
  loadSystemConfig,
  readJsonBody,
  resolveSessionAccount,
  sbFetch,
  sbRpc
} from '../../_lib/supabase.js';

interface BuyerOrderDbRow {
  id: string;
  product_id: string;
  product_name: string;
  plan_slot: string;
  duration_id?: number;
  supplier_cost_usd?: number | string;
  method?: string;
  payment_ref?: string;
  status: string;
  license_key: string;
}

interface DepositReviewDbRow {
  id: string;
  payment_id: string;
  username: string;
  method: string;
  utr: string;
  status: string;
}

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor || actor.role !== 'owner') {
      return errorResponse('Forbidden: Owner access required.', 403);
    }

    const body = await readJsonBody<{
      type?:
        | 'review_deposit'
        | 'review_order'
        | 'save_product'
        | 'save_system'
        | 'sync_supplier'
        | 'apply_markup'
        | 'save_supplier'
        | 'save_razorpay';
      depositId?: string;
      orderId?: string;
      decision?: 'COMPLETED' | 'REJECTED';
      product?: ProductItem;
      system?: Partial<SystemConfig>;
      markupPercent?: number;
      supplier?: {
        apiUrl?: string;
        apiToken?: string;
        defaultMarkupPercent?: number;
      };
      razorpay?: {
        enabled?: boolean;
        keyId?: string;
        keySecret?: string;
        webhookSecret?: string;
      };
    }>(request);

    if (body.type === 'review_deposit') {
      const depositId = typeof body.depositId === 'string' ? body.depositId.trim() : '';
      const decision = body.decision === 'COMPLETED' ? 'COMPLETED' : body.decision === 'REJECTED' ? 'REJECTED' : null;
      if (!depositId || !decision) {
        return errorResponse('Deposit ID and valid decision (COMPLETED/REJECTED) required.', 400);
      }

      const depRows = await sbFetch<DepositReviewDbRow[]>(
        `/rest/v1/montage_deposits?id=eq.${encodeURIComponent(depositId)}&select=id,payment_id,username,method,utr,status&limit=1`
      );
      const dep = Array.isArray(depRows) ? depRows[0] : null;
      if (!dep) return errorResponse('Deposit request not found.', 404);

      if (dep.method === 'Razorpay') {
        if (decision === 'COMPLETED') {
          const verified = await verifyAndFulfillRazorpayPayment({
            razorpayOrderId: dep.utr || '',
            verifyMode: 'sync',
            actorUsername: actor.username,
            actorRole: actor.role
          });
          if (!verified.fulfilled) {
            return errorResponse(verified.error || 'Razorpay has not captured payment for this deposit yet.', 409);
          }
          return jsonResponse({ success: true, status: 'COMPLETED', balanceUsd: verified.balanceUsd });
        }

        const cancelRes = await cancelPendingRazorpayTransaction({
          razorpayOrderId: dep.utr,
          depositId: dep.id,
          actorUsername: actor.username,
          actorRole: actor.role
        });
        if (cancelRes.fulfilled) {
          return errorResponse('Razorpay payment was already captured — wallet balance was credited instead.', 409);
        }
        return jsonResponse({ success: true, status: 'REJECTED' });
      }

      const res = await sbRpc<{ success?: boolean; error?: string; status?: string }>('rpc_montage_review_deposit', {
        p_actor_username: actor.username,
        p_deposit_id: depositId,
        p_decision: decision
      });
      if (!res?.success) return errorResponse(res?.error || 'Failed reviewing deposit.', 400);
      return jsonResponse({ success: true, status: res.status });
    }

    if (body.type === 'review_order') {
      const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
      const decision = body.decision === 'COMPLETED' ? 'COMPLETED' : body.decision === 'REJECTED' ? 'REJECTED' : null;
      if (!orderId || !decision) {
        return errorResponse('Order ID and valid decision required.', 400);
      }

      const rows = await sbFetch<BuyerOrderDbRow[]>(
        `/rest/v1/montage_buyer_orders?id=eq.${encodeURIComponent(orderId)}&select=id,product_id,product_name,plan_slot,duration_id,supplier_cost_usd,method,payment_ref,status,license_key&limit=1`
      );
      const ord = Array.isArray(rows) ? rows[0] : null;
      if (!ord) return errorResponse('Buyer order not found.', 404);
      if (ord.status !== 'PENDING') {
        return errorResponse(`Order already processed (${ord.status}).`, 400);
      }

      if (ord.method === 'Razorpay') {
        if (decision === 'COMPLETED') {
          const verified = await verifyAndFulfillRazorpayPayment({
            razorpayOrderId: ord.payment_ref || '',
            verifyMode: 'sync',
            actorUsername: actor.username,
            actorRole: actor.role
          });
          if (!verified.fulfilled) {
            return errorResponse(verified.error || 'Razorpay payment has not been captured yet.', 409);
          }
          return jsonResponse({ success: true, status: 'COMPLETED', key: verified.order?.key || '' });
        }

        const cancelRes = await cancelPendingRazorpayTransaction({
          razorpayOrderId: ord.payment_ref,
          orderId: ord.id,
          actorUsername: actor.username,
          actorRole: actor.role
        });
        if (cancelRes.fulfilled) {
          return errorResponse('Razorpay payment was already captured — order has been fulfilled instead.', 409);
        }
        return jsonResponse({ success: true, status: 'REJECTED', key: '' });
      }

      if (decision === 'COMPLETED') {
        try {
          const fulfilled = await fulfillBuyerOrderOnce(ord, actor.username);
          if (!fulfilled.fulfilled) {
            return errorResponse(fulfilled.error || 'Upstream supplier fulfillment failed.', fulfilled.inProgress ? 409 : 502);
          }
          return jsonResponse({ success: true, status: 'COMPLETED', key: fulfilled.licenseKey });
        } catch (supErr) {
          return errorResponse(
            supErr instanceof Error ? supErr.message : 'Upstream supplier fulfillment failed.',
            502
          );
        }
      }

      const res = await sbRpc<{ success?: boolean; error?: string; status?: string }>(
        'rpc_montage_review_buyer_order',
        {
          p_actor_username: actor.username,
          p_order_id: orderId,
          p_decision: decision,
          p_license_key: '',
          p_supplier_cost_usd: 0
        }
      );
      if (!res?.success) return errorResponse(res?.error || 'Failed reviewing order.', 400);
      return jsonResponse({ success: true, status: res.status, key: '' });
    }

    if (body.type === 'sync_supplier') {
      const syncGate = enforceRateLimit(request, {
        bucket: 'admin_sync_supplier',
        keySuffix: actor.username.toLowerCase(),
        limit: 6,
        windowMs: 60_000,
        message: 'Supplier sync cooldown active — please wait a few seconds before syncing again.'
      });
      if (syncGate.blockedResponse) return syncGate.blockedResponse;

      const result = await syncSupplierCatalogToDb();
      await sbFetch('/rest/v1/montage_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: 'Supplier Catalog Synced',
          event_type: 'SUPPLIER_SYNC',
          details: `Synced ${result.syncedCount} products (${result.variantCount} durations) from supplier API`,
          actor_username: actor.username,
          status: 'SUCCESS'
        })
      }).catch(() => {});
      return jsonResponse({ success: true, ...result });
    }

    if (body.type === 'apply_markup') {
      if (actor.role !== 'owner') {
        return errorResponse('Only Owners can bulk-recalculate catalog markup pricing.', 403);
      }
      const markupGate = enforceRateLimit(request, {
        bucket: 'admin_sync_supplier',
        keySuffix: actor.username.toLowerCase(),
        limit: 6,
        windowMs: 60_000,
        message: 'Markup recalculation cooldown active — please wait before re-applying.'
      });
      if (markupGate.blockedResponse) return markupGate.blockedResponse;
      const markupPercent = Math.max(0, Math.min(500, roundMoney(Number(body.markupPercent) || 0)));
      const result = await syncSupplierCatalogToDb({ forceResetPricing: true, markupPercent });
      await sbFetch('/rest/v1/montage_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: 'Global Markup Applied',
          event_type: 'SUPPLIER_MARKUP',
          details: `Recalculated ${result.variantCount} plans at +${markupPercent}% over supplier wholesale`,
          actor_username: actor.username,
          status: 'SUCCESS'
        })
      }).catch(() => {});
      return jsonResponse({ success: true, markupPercent, ...result });
    }

    if (body.type === 'save_razorpay') {
      if (actor.role !== 'owner') {
        return errorResponse('Only Owners can update Razorpay gateway settings.', 403);
      }
      const razorpay = await saveRazorpaySettings(body.razorpay ?? {});
      await sbFetch('/rest/v1/montage_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: 'Razorpay Gateway Updated',
          event_type: 'SECURITY',
          details: `Razorpay ${razorpay.enabled ? 'enabled' : 'disabled'} (${razorpay.keyId || 'no keyId'})`,
          actor_username: actor.username,
          status: 'SUCCESS'
        })
      }).catch(() => {});
      return jsonResponse({ success: true, razorpay });
    }

    if (body.type === 'save_supplier') {
      if (actor.role !== 'owner') {
        return errorResponse('Only Owners can update upstream supplier credentials.', 403);
      }
      const sup = await saveSupplierSettings(body.supplier ?? {});
      await sbFetch('/rest/v1/montage_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: 'Supplier Config Updated',
          event_type: 'SECURITY',
          details: `Updated supplier endpoint (${sup.apiUrl})`,
          actor_username: actor.username,
          status: 'SUCCESS'
        })
      }).catch(() => {});
      return jsonResponse({ success: true, supplier: sup });
    }

    if (body.type === 'save_product') {
      const p = body.product;
      if (!p || !p.name || !p.name.trim()) {
        return errorResponse('Product name is required.', 400);
      }

      const existingProducts = await loadProducts();
      const reqId = typeof p.id === 'string' && p.id.trim() ? p.id.trim().toLowerCase() : '';
      const existing = existingProducts.find(
        (row) => row.id.toLowerCase() === reqId || row.name.toLowerCase() === p.name.trim().toLowerCase()
      );
      if (!existing && p.source !== 'supplier') {
        return errorResponse('Catalog products are synced from the upstream supplier API.', 400);
      }

      const cleanId = existing?.id ?? reqId;
      const incomingVariants = normalizeProductVariants(p.variants);
      const mergedVariants = (existing?.variants ?? incomingVariants).map((prevVar) => {
        const edited = incomingVariants.find(
          (v) =>
            (prevVar.durationId !== undefined && v.durationId === prevVar.durationId) ||
            v.id === prevVar.id ||
            v.slot.toLowerCase() === prevVar.slot.toLowerCase()
        );
        const priceUsd = edited ? Math.max(0, roundMoney(edited.priceUsd)) : prevVar.priceUsd;
        return {
          ...prevVar,
          priceUsd,
          label: `${prevVar.slot} — $${priceUsd.toFixed(2)}`
        };
      });

      const sanitized: ProductItem = {
        id: cleanId,
        name: existing?.name || p.name.trim(),
        platform: normalizePlatform(p.platform),
        version: typeof p.version === 'string' && p.version.trim() ? p.version.trim() : existing?.version || '1.0.0',
        downloadUrl: typeof p.downloadUrl === 'string' ? p.downloadUrl.trim() : existing?.downloadUrl || '',
        status: p.status === 'MAINTENANCE' || p.status === 'INACTIVE' ? p.status : 'ACTIVE',
        supplierProductId: existing?.supplierProductId ?? null,
        source: existing?.source ?? 'supplier',
        variants: mergedVariants
      };

      await sbFetch(`/rest/v1/montage_products?id=eq.${encodeURIComponent(sanitized.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          platform: sanitized.platform,
          version: sanitized.version,
          download_url: sanitized.downloadUrl,
          status: sanitized.status,
          variants: sanitized.variants,
          updated_at: new Date().toISOString()
        })
      });

      invalidateProductsCache();
      return jsonResponse({ success: true, product: sanitized });
    }

    if (body.type === 'save_system') {
      if (actor.role !== 'owner') {
        return errorResponse('Only Owners can modify global gateway and rate settings.', 403);
      }
      const patch = body.system ?? {};
      const existing = await loadSystemConfig();
      const next: SystemConfig = {
        brandName: typeof patch.brandName === 'string' && patch.brandName.trim() ? patch.brandName.trim() : existing.brandName,
        apiBaseUrl: typeof patch.apiBaseUrl === 'string' ? patch.apiBaseUrl.trim() : existing.apiBaseUrl,
        usdtToInrRate:
          typeof patch.usdtToInrRate === 'number' && Number.isFinite(patch.usdtToInrRate) && patch.usdtToInrRate > 0
            ? roundMoney(patch.usdtToInrRate)
            : existing.usdtToInrRate,
        allowBuyerSelfHwidReset:
          typeof patch.allowBuyerSelfHwidReset === 'boolean'
            ? patch.allowBuyerSelfHwidReset
            : existing.allowBuyerSelfHwidReset,
        maintenanceMode:
          typeof patch.maintenanceMode === 'boolean' ? patch.maintenanceMode : existing.maintenanceMode
      };

      await sbFetch('/rest/v1/montage_config?on_conflict=key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          key: 'system_settings',
          value: next,
          updated_at: new Date().toISOString()
        })
      });

      invalidateConfigCache();
      return jsonResponse({ success: true, system: next });
    }

    return errorResponse('Unsupported owner action.', 400);
  } catch (err) {
    return handleRouteError('POST /api/admin/action', err, 'Owner operation failed.', 500, true);
  }
}
