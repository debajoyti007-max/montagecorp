import {
  DEFAULT_SELLER_PERMISSIONS,
  roundMoney,
  sanitizeBuyerPermissions,
  sanitizePermissions,
  type AccountPermissions
} from '../../_lib/portalConfig.js';
import {
  errorResponse,
  isInDownline,
  jsonResponse,
  readJsonBody,
  resolveSessionAccount,
  sbFetch,
  sbRpc,
  type DbAccountRow
} from '../../_lib/supabase.js';

function clampResellerPermissions(
  requested: AccountPermissions,
  actorPerms: AccountPermissions
): AccountPermissions {
  return {
    generateKeys: requested.generateKeys && actorPerms.generateKeys,
    keyHistory: requested.keyHistory && actorPerms.keyHistory,
    transactions: requested.transactions && actorPerms.transactions,
    telegramBot: requested.telegramBot && actorPerms.telegramBot,
    addBalance: requested.addBalance && actorPerms.addBalance,
    deposits: requested.deposits && actorPerms.deposits,
    subResellers: requested.subResellers && actorPerms.subResellers,
    deviceReset: requested.deviceReset && actorPerms.deviceReset,
    resetKeys: requested.resetKeys && actorPerms.resetKeys,
    apiAccess: requested.apiAccess && actorPerms.apiAccess
  };
}

function sanitizeAllowedProducts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((v) => String(v || '').trim()).filter(Boolean))];
}

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor) {
      return errorResponse('Unauthorized: Please sign in again.', 401);
    }

    const body = await readJsonBody<{
      type?: 'create' | 'permissions' | 'pricing' | 'balance' | 'ban';
      username?: string;
      email?: string;
      password?: string;
      role?: 'reseller' | 'admin' | 'buyer';
      initialBalanceUsd?: number;
      permissions?: AccountPermissions;
      discountPercent?: number;
      allowedProducts?: string[];
      targetUsername?: string;
      amountUsd?: number;
      mode?: 'add' | 'set';
      action?: 'BAN' | 'UNBAN';
    }>(request);

    if (actor.role === 'buyer') {
      return errorResponse('Forbidden: Buyer accounts cannot manage reseller accounts.', 403);
    }

    const privileged = actor.role === 'owner' || actor.role === 'admin';

    if (body.type === 'create') {
      if (!privileged && !actor.permissions.subResellers) {
        return errorResponse('Permission denied: Sub-seller creation is disabled.', 403);
      }

      const requestedRole =
        body.role === 'admin' ? 'admin' : body.role === 'buyer' ? 'buyer' : 'reseller';
      if (requestedRole === 'admin' && actor.role !== 'owner') {
        return errorResponse('Only Owners can create Admin accounts.', 403);
      }
      if (requestedRole === 'buyer' && !privileged) {
        return errorResponse('Only Owner or Admin can create Buyer accounts directly.', 403);
      }

      const requestedPerms =
        requestedRole === 'buyer'
          ? sanitizeBuyerPermissions(body.permissions)
          : sanitizePermissions(body.permissions ?? DEFAULT_SELLER_PERMISSIONS);
      const effectivePerms =
        actor.role === 'reseller' ? clampResellerPermissions(requestedPerms, actor.permissions) : requestedPerms;

      const reqDisc = Math.min(90, Math.max(0, roundMoney(Number(body.discountPercent) || 0)));
      const effectiveDisc = actor.role === 'reseller' ? Math.min(reqDisc, actor.discountPercent) : reqDisc;

      let effectiveAllowed = sanitizeAllowedProducts(body.allowedProducts);
      if (actor.role === 'reseller' && actor.allowedProducts.length > 0) {
        const intersected = effectiveAllowed.filter((id) => actor.allowedProducts.includes(id));
        effectiveAllowed = intersected.length > 0 ? intersected : [...actor.allowedProducts];
      }

      const res = await sbRpc<{ success?: boolean; error?: string; username?: string; id?: string }>('rpc_montage_create_account', {
        p_actor_username: actor.username,
        p_username: typeof body.username === 'string' ? body.username.trim().toLowerCase() : '',
        p_password: typeof body.password === 'string' ? body.password : '',
        p_email: typeof body.email === 'string' ? body.email.trim() : '',
        p_role: requestedRole === 'admin' ? 'admin' : 'reseller',
        p_initial_balance: Math.max(0, roundMoney(Number(body.initialBalanceUsd) || 0)),
        p_permissions: effectivePerms,
        p_discount_percent: effectiveDisc,
        p_allowed_products: effectiveAllowed
      });

      if (!res?.success) {
        return errorResponse(res?.error || 'Failed creating account.', 400);
      }

      if (requestedRole === 'buyer' && res.id) {
        await sbFetch(`/rest/v1/montage_accounts?id=eq.${encodeURIComponent(res.id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            role: 'buyer',
            permissions: requestedPerms,
            updated_at: new Date().toISOString()
          })
        });
      }

      return jsonResponse({ success: true, username: res.username, role: requestedRole });
    }

    if (body.type === 'permissions' || body.type === 'pricing') {
      if (!privileged) {
        return errorResponse('Permission denied: Only Owner or Admin can edit account access.', 403);
      }
      const target = typeof body.targetUsername === 'string' ? body.targetUsername.trim().toLowerCase() : '';
      if (!target) {
        return errorResponse('Target username is required.', 400);
      }

      const allAccounts = await sbFetch<DbAccountRow[]>(
        '/rest/v1/montage_accounts?select=id,username,role,uplink,permissions,discount_percent,allowed_products&limit=500'
      );
      const targetRow = allAccounts.find((a) => a.username.toLowerCase() === target);
      if (!targetRow) return errorResponse('Target account not found.', 404);
      if (targetRow.role.toLowerCase() === 'owner') {
        return errorResponse('Owner permissions cannot be restricted.', 403);
      }
      if (actor.role !== 'owner' && !isInDownline(allAccounts, actor.username, targetRow.username, false)) {
        return errorResponse('Target account is outside your downline.', 403);
      }

      const patchPayload: Record<string, unknown> = {
        updated_at: new Date().toISOString()
      };
      if (body.permissions) {
        patchPayload.permissions =
          targetRow.role.toLowerCase() === 'buyer'
            ? sanitizeBuyerPermissions(body.permissions)
            : sanitizePermissions(body.permissions);
      }
      if (body.discountPercent !== undefined) {
        patchPayload.discount_percent = Math.min(90, Math.max(0, roundMoney(Number(body.discountPercent) || 0)));
      }
      if (body.allowedProducts !== undefined) {
        patchPayload.allowed_products = sanitizeAllowedProducts(body.allowedProducts);
      }

      await sbFetch(`/rest/v1/montage_accounts?id=eq.${encodeURIComponent(targetRow.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(patchPayload)
      });

      await sbFetch('/rest/v1/montage_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: body.type === 'pricing' ? 'Tier Pricing Updated' : 'Permissions Updated',
          event_type: 'SECURITY',
          details: `Updated ${body.type} for @${targetRow.username}`,
          actor_username: actor.username,
          status: 'SUCCESS'
        })
      }).catch(() => {});

      return jsonResponse({ success: true });
    }

    if (body.type === 'balance') {
      if (!privileged) {
        return errorResponse('Permission denied: Only Owner or Admin can adjust balances.', 403);
      }
      const target = typeof body.targetUsername === 'string' ? body.targetUsername.trim().toLowerCase() : '';
      if (!target) return errorResponse('Target username is required.', 400);

      if (actor.role !== 'owner') {
        const allAccounts = await sbFetch<DbAccountRow[]>(
          '/rest/v1/montage_accounts?select=id,username,role,uplink&limit=500'
        );
        if (!isInDownline(allAccounts, actor.username, target, false)) {
          return errorResponse('Target account is outside your downline.', 403);
        }
      }

      const res = await sbRpc<{ success?: boolean; error?: string }>('rpc_montage_adjust_balance', {
        p_actor_username: actor.username,
        p_target_username: target,
        p_amount_usd: roundMoney(Number(body.amountUsd) || 0),
        p_mode: body.mode === 'set' ? 'set' : 'add'
      });

      if (!res?.success) return errorResponse(res?.error || 'Balance adjustment failed.', 400);
      return jsonResponse({ success: true });
    }

    if (body.type === 'ban') {
      if (!privileged) {
        return errorResponse('Permission denied: Only Owner or Admin can moderate accounts.', 403);
      }
      const target = typeof body.targetUsername === 'string' ? body.targetUsername.trim().toLowerCase() : '';
      if (!target) return errorResponse('Target username is required.', 400);

      const allAccounts = await sbFetch<DbAccountRow[]>(
        '/rest/v1/montage_accounts?select=id,username,role,uplink&limit=500'
      );
      const targetRow = allAccounts.find((a) => a.username.toLowerCase() === target);
      if (!targetRow) return errorResponse('Target account not found.', 404);
      if (targetRow.role.toLowerCase() === 'owner') {
        return errorResponse('Owner account cannot be banned.', 403);
      }
      if (actor.role !== 'owner' && !isInDownline(allAccounts, actor.username, targetRow.username, false)) {
        return errorResponse('Target account is outside your downline.', 403);
      }

      const nextStatus = body.action === 'BAN' ? 'BANNED' : 'ACTIVE';
      await sbFetch(`/rest/v1/montage_accounts?id=eq.${encodeURIComponent(targetRow.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ status: nextStatus, updated_at: new Date().toISOString() })
      });

      if (nextStatus === 'BANNED') {
        await sbFetch(`/rest/v1/montage_sessions?account_id=eq.${encodeURIComponent(targetRow.id)}`, {
          method: 'DELETE'
        }).catch(() => {});
      }

      await sbFetch('/rest/v1/montage_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: `Account ${nextStatus}`,
          event_type: 'MODERATION',
          details: `@${targetRow.username} set to ${nextStatus}`,
          actor_username: actor.username,
          status: 'SUCCESS'
        })
      }).catch(() => {});

      return jsonResponse({ success: true });
    }

    return errorResponse('Unsupported account action.', 400);
  } catch (err) {
    console.error('POST /api/accounts/manage error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Account operation failed.', 500);
  }
}
