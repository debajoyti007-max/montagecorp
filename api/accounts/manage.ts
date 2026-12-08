import {
  DEFAULT_SELLER_PERMISSIONS,
  mapPermissionsToDb,
  roundMoney,
  type AccountPermissions
} from '../_lib/portalConfig.js';
import {
  errorResponse,
  isInDownline,
  isRootOwner,
  jsonResponse,
  readJsonBody,
  resolveSessionAccount,
  sbFetch,
  sbRpc,
  type DbAccountRow
} from '../_lib/supabase.js';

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
      initialBalance?: number;
      permissions?: AccountPermissions;
      targetUsername?: string;
      amount?: number;
      mode?: 'add' | 'set';
      action?: 'BAN' | 'UNBAN';
    }>(request);

    const privileged = isRootOwner(actor) || actor.role === 'owner' || actor.role === 'admin';

    if (body.type === 'create') {
      if (!privileged && !actor.permissions.subResellers) {
        return errorResponse('Permission denied: Sub-seller creation is disabled.', 403);
      }

      const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
      const email = typeof body.email === 'string' ? body.email.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
        return errorResponse('Username must be 3-32 alphanumeric characters (a-z, 0-9, _.-).', 400);
      }
      if (password.length < 4) {
        return errorResponse('Password must be at least 4 characters.', 400);
      }

      const requestedRole = body.role === 'admin' ? 'admin' : 'reseller';
      if (requestedRole === 'admin' && actor.role !== 'owner' && !isRootOwner(actor)) {
        return errorResponse('Only Owners can create Admin accounts.', 403);
      }

      const initialBalance = Math.max(0, roundMoney(Number(body.initialBalance) || 0));
      const isOwner = actor.role === 'owner' || isRootOwner(actor);

      if (!isOwner && initialBalance > actor.balance) {
        return errorResponse(`Insufficient wallet balance to fund ₹${initialBalance}.`, 400);
      }

      if (!isOwner && initialBalance > 0) {
        const nextActorBal = roundMoney(actor.balance - initialBalance);
        const updatedActor = await sbFetch<{ balance: number }[]>(
          `/rest/v1/rymon_accounts?id=eq.${encodeURIComponent(actor.id)}&balance=eq.${encodeURIComponent(String(actor.balance))}`,
          {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({ balance: nextActorBal, updated_at: new Date().toISOString() })
          }
        );
        if (!Array.isArray(updatedActor) || updatedActor.length === 0) {
          return errorResponse('Wallet balance changed concurrently; please retry.', 409);
        }
      }

      const rpcRes = await sbRpc<{ success?: boolean; error?: string; id?: string; username?: string }>(
        'rpc_rymon_register_account',
        {
          p_username: username,
          p_password: password,
          p_email: email,
          p_role: requestedRole,
          p_initial_balance: initialBalance,
          p_uplink: actor.username,
          p_referral_code: '',
          p_subscription_days: 30
        }
      );

      if (!rpcRes?.success) {
        if (!isOwner && initialBalance > 0) {
          await sbFetch(`/rest/v1/rymon_accounts?id=eq.${encodeURIComponent(actor.id)}`, {
            method: 'PATCH',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ balance: actor.balance, updated_at: new Date().toISOString() })
          }).catch((refundErr) => console.error('Failed to refund on account create error:', refundErr));
        }
        return errorResponse(rpcRes?.error || 'Failed creating account.', 400);
      }

      const permsPayload = mapPermissionsToDb(
        body.permissions ?? DEFAULT_SELLER_PERMISSIONS,
        { allow_ff_max: true }
      );
      await sbFetch(`/rest/v1/rymon_accounts?username=eq.${encodeURIComponent(username)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ permissions: permsPayload, updated_at: new Date().toISOString() })
      }).catch((err) => console.error('Permissions initialization warning:', err));

      return jsonResponse({ success: true, username });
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
        '/rest/v1/rymon_accounts?select=id,username,role,uplink,permissions&limit=500'
      );
      const targetRow = allAccounts.find((a) => a.username.toLowerCase() === target);
      if (!targetRow) return errorResponse('Target account not found.', 404);

      if (!isRootOwner(actor)) {
        if (targetRow.role.toLowerCase() === 'owner' || !isInDownline(allAccounts, actor.username, targetRow.username, false)) {
          return errorResponse('Power restriction: Target account is outside your downline.', 403);
        }
      }

      const nextPerms = mapPermissionsToDb(body.permissions, targetRow.permissions);
      const res = await sbRpc<{ success?: boolean; error?: string }>('rpc_rymon_update_permissions', {
        p_username: targetRow.username,
        p_permissions: nextPerms,
        p_actor_username: actor.username,
        p_session_token: actor.sessionToken
      });
      if (!res?.success) return errorResponse(res?.error || 'Failed updating permissions.', 400);
      return jsonResponse({ success: true });
    }

    if (body.type === 'balance') {
      if (!privileged) {
        return errorResponse('Permission denied: Only Owner or Admin can adjust balances.', 403);
      }
      const target = typeof body.targetUsername === 'string' ? body.targetUsername.trim() : '';
      const amount = roundMoney(Number(body.amount) || 0);
      const mode = body.mode === 'set' ? 'set' : 'add';
      const res = await sbRpc<{ success?: boolean; error?: string }>('rpc_rymon_transfer_balance', {
        p_sender_username: actor.username,
        p_target_username: target,
        p_amount: amount,
        p_mode: mode,
        p_session_token: actor.sessionToken
      });
      if (!res?.success) return errorResponse(res?.error || 'Balance adjustment failed.', 400);
      return jsonResponse({ success: true });
    }

    if (body.type === 'ban') {
      if (!privileged) {
        return errorResponse('Permission denied: Only Owner or Admin can moderate accounts.', 403);
      }
      const target = typeof body.targetUsername === 'string' ? body.targetUsername.trim() : '';
      const action = body.action === 'BAN' ? 'ban' : 'unban';
      const res = await sbRpc<{ success?: boolean; message?: string; error?: string }>('rpc_rymon_ban_unban', {
        p_target: target,
        p_type: 'user',
        p_action: action,
        p_actor_username: actor.username,
        p_session_token: actor.sessionToken
      });
      if (!res?.success) return errorResponse(res?.message || res?.error || 'Account moderation failed.', 400);
      return jsonResponse({ success: true });
    }

    return errorResponse('Unsupported account action.', 400);
  } catch (err) {
    console.error('POST /api/accounts/manage error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Account operation failed.', 500);
  }
}
