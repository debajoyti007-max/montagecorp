import { roundMoney } from './portalConfig.js';
import { applyLivePostMintStockUpdate, callSupplierGenerateKey } from './supplier.js';
import { formatLicenseKey, loadProducts, sbFetch, sbRpc } from './supabase.js';

interface BuyerOrderForFulfill {
  id: string;
  product_id: string;
  product_name: string;
  plan_slot: string;
  duration_id?: number;
  supplier_cost_usd?: number | string;
  status: string;
  license_key: string;
}

interface IdemLockRow {
  idem_key: string;
  response_json?: {
    status?: string;
    licenseKey?: string;
    supplierCostUsd?: number;
    startedAt?: number;
  };
  created_at?: string;
}

async function resolveOwnerUsername(fallbackActor: string): Promise<string> {
  if (fallbackActor) return fallbackActor;
  const owners = await sbFetch<{ username: string }[]>(
    '/rest/v1/montage_accounts?role=eq.owner&select=username&limit=1'
  );
  return Array.isArray(owners) && owners[0]?.username ? owners[0].username : 'system_fulfillment';
}

/**
 * Atomically claims, purchases (once via upstream supplier with BUYER-${orderId} idempotency),
 * caches the issued key prior to DB finalization, and completes a PENDING buyer order.
 */
export async function fulfillBuyerOrderOnce(
  ord: BuyerOrderForFulfill,
  actorUsername = ''
): Promise<{ fulfilled: boolean; licenseKey: string; alreadyCompleted?: boolean; inProgress?: boolean; error?: string }> {
  if (ord.status === 'COMPLETED') {
    return { fulfilled: true, licenseKey: ord.license_key, alreadyCompleted: true };
  }
  if (ord.status !== 'PENDING') {
    return { fulfilled: false, licenseKey: '', error: `Order already processed (${ord.status}).` };
  }

  const lockKey = `fulfill_order:${ord.id}`;
  const releaseLock = async () => {
    await sbFetch(`/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(lockKey)}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' }
    }).catch(() => {});
  };

  let cachedKey = '';
  let cachedSupCost = 0;

  // 1. Acquire atomic distributed insert lock on montage_idempotency
  try {
    await sbFetch('/rest/v1/montage_idempotency', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        idem_key: lockKey,
        actor_username: 'order_fulfill',
        response_json: { status: 'IN_PROGRESS', startedAt: Date.now() },
        created_at: new Date().toISOString()
      })
    });
  } catch {
    // Conflict or lock exists — inspect cached state
    const existing = await sbFetch<IdemLockRow[]>(
      `/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(lockKey)}&select=idem_key,response_json,created_at&limit=1`
    );
    const lock = Array.isArray(existing) ? existing[0] : null;
    if (lock?.response_json?.licenseKey) {
      cachedKey = String(lock.response_json.licenseKey);
      cachedSupCost = roundMoney(Number(lock.response_json.supplierCostUsd) || 0);
    } else if (
      lock?.response_json?.status === 'IN_PROGRESS' &&
      Date.now() - new Date(lock.created_at || 0).getTime() < 60000
    ) {
      return { fulfilled: false, licenseKey: '', inProgress: true, error: 'Order fulfillment already in progress.' };
    } else {
      // Stale IN_PROGRESS lock (>60s old): reclaim safely
      await sbFetch(`/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(lockKey)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          response_json: { status: 'IN_PROGRESS', startedAt: Date.now() },
          created_at: new Date().toISOString()
        })
      });
    }
  }

  let licenseKey = cachedKey;
  let supplierCostUsd = cachedSupCost;

  // 2. If not already cached from a prior RPC retry, mint from supplier ONCE
  if (!licenseKey) {
    try {
      const products = await loadProducts();
      const matchedProd = products.find(
        (p) =>
          p.id.toLowerCase() === ord.product_id.toLowerCase() ||
          p.name.toLowerCase() === ord.product_name.toLowerCase()
      );
      // Prefer stored duration_id strictly when > 0; fall back to slot only if duration_id missing
      const matchedVar =
        ord.duration_id && ord.duration_id > 0
          ? matchedProd?.variants.find((v) => v.durationId === ord.duration_id)
          : matchedProd?.variants.find((v) => v.slot.toLowerCase() === ord.plan_slot.toLowerCase());

      const resolvedDurationId =
        matchedVar?.durationId ?? (ord.duration_id && ord.duration_id > 0 ? ord.duration_id : undefined);
      const resolvedSupProdId = matchedProd?.supplierProductId ?? undefined;
      supplierCostUsd = roundMoney(matchedVar?.supplierPriceUsd ?? Number(ord.supplier_cost_usd ?? 0));

      if (resolvedDurationId !== undefined || resolvedSupProdId !== undefined) {
        const upstream = await callSupplierGenerateKey({
          durationId: resolvedDurationId,
          productId: resolvedSupProdId,
          quantity: 1,
          idempotencyKey: `BUYER-${ord.id}`
        });
        licenseKey = upstream.keys[0] ?? '';
        if (matchedProd) {
          void applyLivePostMintStockUpdate(
            matchedProd.id,
            resolvedDurationId,
            matchedVar?.slot ?? ord.plan_slot,
            1
          );
        }
      } else {
        licenseKey = formatLicenseKey('MONTAGE');
      }

      if (!licenseKey) {
        await releaseLock();
        return { fulfilled: false, licenseKey: '', error: 'Supplier returned empty key.' };
      }

      // Cache acquired key BEFORE calling review RPC so retry never re-buys upstream
      await sbFetch(`/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(lockKey)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          response_json: { status: 'KEY_ACQUIRED', licenseKey, supplierCostUsd }
        })
      });
    } catch (err) {
      await releaseLock();
      throw err;
    }
  }

  // 3. Finalize DB order + insert license row atomically
  const ownerActor = await resolveOwnerUsername(actorUsername);
  const res = await sbRpc<{ success?: boolean; error?: string; status?: string }>('rpc_montage_review_buyer_order', {
    p_actor_username: ownerActor,
    p_order_id: ord.id,
    p_decision: 'COMPLETED',
    p_license_key: licenseKey,
    p_supplier_cost_usd: supplierCostUsd
  });

  if (!res?.success) {
    return { fulfilled: false, licenseKey, error: res?.error || 'Failed committing fulfilled order.' };
  }

  await sbFetch(`/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(lockKey)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      response_json: { status: 'COMPLETED', licenseKey, supplierCostUsd }
    })
  }).catch(() => {});

  return { fulfilled: true, licenseKey };
}
