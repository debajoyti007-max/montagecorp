import {
  normalizePlatform,
  normalizeProductVariants,
  roundMoney,
  type ProductItem,
  type SystemConfig
} from '../../_lib/portalConfig.js';
import {
  errorResponse,
  formatLicenseKey,
  jsonResponse,
  loadSystemConfig,
  readJsonBody,
  resolveSessionAccount,
  sbFetch,
  sbRpc
} from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor || (actor.role !== 'owner' && actor.role !== 'admin')) {
      return errorResponse('Forbidden: Admin or Owner access required.', 403);
    }

    const body = await readJsonBody<{
      type?: 'review_deposit' | 'review_order' | 'save_product' | 'save_system';
      depositId?: string;
      orderId?: string;
      decision?: 'COMPLETED' | 'REJECTED';
      product?: ProductItem;
      system?: Partial<SystemConfig>;
    }>(request);

    if (body.type === 'review_deposit') {
      const depositId = typeof body.depositId === 'string' ? body.depositId.trim() : '';
      const decision = body.decision === 'COMPLETED' ? 'COMPLETED' : body.decision === 'REJECTED' ? 'REJECTED' : null;
      if (!depositId || !decision) {
        return errorResponse('Deposit ID and valid decision (COMPLETED/REJECTED) required.', 400);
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

      const licenseKey = decision === 'COMPLETED' ? formatLicenseKey('MONTAGE') : '';
      const res = await sbRpc<{ success?: boolean; error?: string; status?: string }>(
        'rpc_montage_review_buyer_order',
        {
          p_actor_username: actor.username,
          p_order_id: orderId,
          p_decision: decision,
          p_license_key: licenseKey
        }
      );
      if (!res?.success) return errorResponse(res?.error || 'Failed reviewing order.', 400);
      return jsonResponse({ success: true, status: res.status, key: licenseKey });
    }

    if (body.type === 'save_product') {
      const p = body.product;
      if (!p || !p.name || !p.name.trim()) {
        return errorResponse('Product name is required.', 400);
      }

      const cleanName = p.name.trim();
      const cleanId =
        typeof p.id === 'string' && p.id.trim()
          ? p.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-')
          : cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-');

      const sanitized: ProductItem = {
        id: cleanId,
        name: cleanName,
        platform: normalizePlatform(p.platform),
        version: typeof p.version === 'string' && p.version.trim() ? p.version.trim() : '1.0.0',
        downloadUrl: typeof p.downloadUrl === 'string' ? p.downloadUrl.trim() : '',
        status: p.status === 'MAINTENANCE' || p.status === 'INACTIVE' ? p.status : 'ACTIVE',
        variants: normalizeProductVariants(p.variants)
      };

      await sbFetch('/rest/v1/montage_products?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          id: sanitized.id,
          name: sanitized.name,
          platform: sanitized.platform,
          version: sanitized.version,
          download_url: sanitized.downloadUrl,
          status: sanitized.status,
          variants: sanitized.variants,
          updated_at: new Date().toISOString()
        })
      });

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
        upiId: typeof patch.upiId === 'string' ? patch.upiId.trim() : existing.upiId,
        trc20Address: typeof patch.trc20Address === 'string' ? patch.trc20Address.trim() : existing.trc20Address,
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

      return jsonResponse({ success: true, system: next });
    }

    return errorResponse('Unsupported admin action.', 400);
  } catch (err) {
    console.error('POST /api/admin/action error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Admin operation failed.', 500);
  }
}
