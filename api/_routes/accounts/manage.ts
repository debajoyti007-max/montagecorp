import {
  DEFAULT_SELLER_PERMISSIONS,
  roundMoney,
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

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor) {
      return errorResponse('Unauthorized: Please sign in again.', 401);
    }

    const body = await readJsonBody<{
      type?: 'create' | 'permissions' | 'balance' | 'ban';
      username?: string;
      email?: string;
      password?: string;
      role?: 'reseller' | 'admin';
      initialBalanceUsd?: number;
      permissions?: AccountPermissions;
      targetUsername?: string;
      amountUsd?: number;
      mode?: 'add' | 'set';
      action?: 'BAN' | 'UNBAN';
    }>(request);

    const privileged = actor.role === 'owner' || actor.role === 'admin';

    if (body.type === 'create') {
      if (!privileged && !actor.permissions.subResellers) {
        return errorResponse('Permission denied: Sub-seller creation is disabled.', 403);
      }

      const requestedRole = body.role === 'admin' ? 'admin' : 'reseller';
      if (requestedRole === 'admin' && actor.role !== 'owner') {
        return errorResponse('Only Owners can create Admin accounts.', 403);
      }

      const res = await sbRpc<{ success?: boolean; error?: string; username?: string }>('rpc_montage_create_account', {
        p_actor_username: actor.username,
        p_username: typeof body.username === 'string' ? body.username.trim().toLowerCase() : '',
        p_password: typeof body.password === 'string' ? body.password : '',
        p_email: typeof body.email === 'string' ? body.email.trim() : '',
        p_role: requestedRole,
        p_initial_balance: Math.max(0, roundMoney(Number(body.initialBalanceUsd) || 0)),
        p_permissions: sanitizePermissions(body.permissions ?? DEFAULT_SELLER_PERMISSIONS)
      });

      if (!res?.success) {
        return errorResponse(res?.error || 'Failed creating account.', 400);
      }
      return jsonResponse({ success: true, username: res.username });
    }

    if (body.type === 'permissions') {
      if (!privileged) {
        return errorResponse('Permission denied: Only Owner or Admin can edit permissions.', 403);
      }
      const target = typeof body.targetUsername === 'string' ? body.targetUsername.trim().toLowerCase() : '';
      if (!target || !body.permissions) {
        return errorResponse('Target username and permissions are required.', 400);
      }

      const allAccounts = await sbFetch<DbAccountRow[]>(
        '/rest/v1/montage_accounts?select=id,username,role,uplink&limit=500'
      );
      const targetRow = allAccounts.find((a) => a.username.toLowerCase() === target);
      if (!targetRow) return errorResponse('Target account not found.', 404);
      if (targetRow.role.toLowerCase() === 'owner') {
        return errorResponse('Owner permissions cannot be restricted.', 403);
      }
      if (actor.role !== 'owner' && !isInDownline(allAccounts, actor.username, targetRow.username, false)) {
        return errorResponse('Target account is outside your downline.', 403);
      }

      const cleanPerms = sanitizePermissions(body.permissions);
      await sbFetch(`/rest/v1/montage_accounts?id=eq.${encodeURIComponent(targetRow.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ permissions: cleanPerms, updated_at: new Date().toISOString() })
      });

      await sbFetch('/rest/v1/montage_activities', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          title: 'Permissions Updated',
          event_type: 'SECURITY',
          details: `Updated permissions for @${targetRow.username}`,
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
