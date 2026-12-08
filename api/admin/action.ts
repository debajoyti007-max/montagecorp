import {
  DEFAULT_SYSTEM_CONFIG,
  normalizePlatform,
  roundMoney,
  type BuyerOrderRecord,
  type ProductItem,
  type SystemConfig
} from '../_lib/portalConfig.js';
import {
  errorResponse,
  formatLicenseKey,
  getBuyerOrders,
  getSysConfig,
  isInDownline,
  isRootOwner,
  jsonResponse,
  readJsonBody,
  resolveSessionAccount,
  sbFetch,
  sbRpc,
  setSysConfig,
  type DbAccountRow
} from '../_lib/supabase.js';

interface DbPaymentRow {
  id: string;
  payment_id: string;
  username: string;
  amount: number | string;
  status: string;
  metadata: Record<string, unknown> | null;
}

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor || (actor.role !== 'owner' && actor.role !== 'admin' && !isRootOwner(actor))) {
      return errorResponse('Forbidden: Admin or Owner access required.', 403);
    }

    const body = await readJsonBody<{
      type?: 'review_deposit' | 'save_product' | 'save_system';
      depositId?: string;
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

      const rows = await sbFetch<DbPaymentRow[]>(
        `/rest/v1/rymon_payments?id=eq.${encodeURIComponent(depositId)}&select=id,payment_id,username,amount,status,metadata&limit=1`
      );
      const dep = Array.isArray(rows) ? rows[0] : null;
      if (!dep) return errorResponse('Deposit request not found.', 404);
      if (String(dep.status).toUpperCase() !== 'PENDING') {
        return errorResponse(`Deposit already processed (${dep.status}).`, 409);
      }

      const meta = dep.metadata && typeof dep.metadata === 'object' ? dep.metadata : {};
      const isBuyerOrder = meta.type === 'buyer_order';

      if (!isRootOwner(actor) && actor.role !== 'owner' && !isBuyerOrder) {
        const allAccounts = await sbFetch<DbAccountRow[]>(
          '/rest/v1/rymon_accounts?select=username,uplink&limit=500'
        );
        if (!isInDownline(allAccounts, actor.username, dep.username, false)) {
          return errorResponse('Power restriction: Deposit belongs to an account outside your downline.', 403);
        }
      }

      const claimed = await sbFetch<DbPaymentRow[]>(
        `/rest/v1/rymon_payments?id=eq.${encodeURIComponent(dep.id)}&status=eq.PENDING`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ status: decision })
        }
      );
      if (!Array.isArray(claimed) || claimed.length === 0) {
        return errorResponse('Deposit was already processed concurrently.', 409);
      }

      if (decision === 'COMPLETED') {
        if (isBuyerOrder) {
          const game = typeof meta.game === 'string' && meta.game ? meta.game : 'Free Fire MAX';
          const plan = typeof meta.planSlot === 'string' && meta.planSlot ? meta.planSlot : '1 Day';
          const issuedKey = formatLicenseKey('MONTAGE');
          const nowIso = new Date().toISOString();

          await sbFetch('/rest/v1/rymon_licenses', {
            method: 'POST',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({
              license_key: issuedKey,
              game,
              plan_duration: plan,
              creator_username: actor.username,
              devices_used: 0,
              devices_max: 1,
              device_hwid: '',
              status: 'WAITING',
              is_paused: false,
              created_at: nowIso,
              updated_at: nowIso
            })
          });

          const orders = await getBuyerOrders();
          const updatedOrders: BuyerOrderRecord[] = orders.map((o) =>
            o.id === dep.payment_id ? { ...o, key: issuedKey } : o
          );
          await setSysConfig('montage_buyer_orders', updatedOrders.slice(0, 200));

          await sbFetch('/rest/v1/rymon_activities', {
            method: 'POST',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({
              title: 'Buyer Order Fulfilled',
              event_type: 'BUYER_ORDER',
              game,
              details: `Order ${dep.payment_id} approved -> ${issuedKey}`,
              actor_username: actor.username,
              status: 'SUCCESS'
            })
          }).catch((err) => console.error('Order activity log warning:', err));
        } else {
          const creditInr = roundMoney(Number(dep.amount) || 0);
          const rpcRes = await sbRpc<{ success?: boolean; error?: string }>('rpc_rymon_topup_balance', {
            p_target_username: dep.username,
            p_amount: creditInr,
            p_mode: 'add',
            p_actor_username: actor.username,
            p_session_token: actor.sessionToken
          });

          if (!rpcRes?.success) {
            await sbFetch(`/rest/v1/rymon_payments?id=eq.${encodeURIComponent(dep.id)}`, {
              method: 'PATCH',
              headers: { Prefer: 'return=minimal' },
              body: JSON.stringify({ status: 'PENDING' })
            }).catch((rollbackErr) => console.error('Deposit status rollback error:', rollbackErr));
            return errorResponse(rpcRes?.error || 'Failed to credit target wallet balance.', 400);
          }
        }
      }

      return jsonResponse({ success: true, status: decision });
    }

    if (body.type === 'save_product') {
      const p = body.product;
      if (!p || !p.name || !p.name.trim()) {
        return errorResponse('Product name is required.', 400);
      }

      const cleanName = p.name.trim();
      const cleanId =
        typeof p.id === 'string' && p.id.trim()
          ? p.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_')
          : cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_');

      const sanitized: ProductItem = {
        id: cleanId,
        name: cleanName,
        platform: normalizePlatform(p.platform),
        version: typeof p.version === 'string' && p.version.trim() ? p.version.trim() : '1.0.0',
        downloadUrl: typeof p.downloadUrl === 'string' ? p.downloadUrl.trim() : '',
        status: p.status === 'MAINTENANCE' || p.status === 'INACTIVE' ? p.status : 'ACTIVE',
        variants: Array.isArray(p.variants) && p.variants.length > 0
          ? p.variants.map((v, idx) => {
              const price = Math.max(0, roundMoney(Number(v.priceInr) || 0));
              const slot = typeof v.slot === 'string' && v.slot.trim() ? v.slot.trim() : `Slot ${idx + 1}`;
              return {
                id: typeof v.id === 'string' && v.id.trim() ? v.id.trim() : `var-${idx}`,
                slot,
                label: `${slot} — ₹${Math.round(price)}`,
                days: Math.max(0, Number(v.days) || 1),
                priceInr: price
              };
            })
          : []
      };

      const meta = await getSysConfig<{ products?: ProductItem[] }>('montage_catalog_meta', { products: [] });
      const current = Array.isArray(meta?.products) ? meta.products : [];
      const idx = current.findIndex((item) => item.id === sanitized.id || item.name.toLowerCase() === cleanName.toLowerCase());
      const nextList = [...current];
      if (idx >= 0) {
        nextList[idx] = sanitized;
      } else {
        nextList.push(sanitized);
      }
      await setSysConfig('montage_catalog_meta', { products: nextList });

      return jsonResponse({ success: true, product: sanitized });
    }

    if (body.type === 'save_system') {
      if (actor.role !== 'owner' && !isRootOwner(actor)) {
        return errorResponse('Only Owners can modify global gateway and rate settings.', 403);
      }
      const patch = body.system ?? {};
      const existing = await getSysConfig<SystemConfig>('montage_system_settings', DEFAULT_SYSTEM_CONFIG);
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
      await setSysConfig('montage_system_settings', next);
      return jsonResponse({ success: true, system: next });
    }

    return errorResponse('Unsupported admin action.', 400);
  } catch (err) {
    console.error('POST /api/admin/action error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Admin operation failed.', 500);
  }
}
