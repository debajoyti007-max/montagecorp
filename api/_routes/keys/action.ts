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
    if (actor.role === 'buyer') {
      return errorResponse('Forbidden: Buyers can self-reset HWID from the Verify Key screen.', 403);
    }

    const body = await readJsonBody<{
      action?: 'pause' | 'reset_hwid' | 'ban' | 'unban' | 'delete';
      licenseKey?: string;
    }>(request);

    const action = body.action;
    const cleanKey = typeof body.licenseKey === 'string' ? body.licenseKey.trim().toUpperCase() : '';
    if (!cleanKey) {
      return errorResponse('License key is required.', 400);
    }
    if (!action || !['pause', 'reset_hwid', 'ban', 'unban', 'delete'].includes(action)) {
      return errorResponse('Unsupported key action.', 400);
    }

    const privileged = actor.role === 'owner' || actor.role === 'admin';
    if (action === 'reset_hwid' && !privileged && !actor.permissions.deviceReset) {
      return errorResponse('Permission denied: Device Reset is disabled on this account.', 403);
    }
    if ((action === 'ban' || action === 'unban' || action === 'delete') && !privileged && !actor.permissions.resetKeys) {
      return errorResponse('Permission denied for key moderation.', 403);
    }
    if (action === 'pause' && !privileged && !actor.permissions.resetKeys && !actor.permissions.keyHistory) {
      return errorResponse('Permission denied for key moderation.', 403);
    }

    const [rows, allAccounts] = await Promise.all([
      sbFetch<{ creator_username: string }[]>(
        `/rest/v1/montage_licenses?license_key=eq.${encodeURIComponent(cleanKey)}&select=creator_username&limit=1`
      ),
      actor.role === 'owner'
        ? Promise.resolve<DbAccountRow[]>([])
        : sbFetch<DbAccountRow[]>('/rest/v1/montage_accounts?select=id,username,role,uplink&limit=500')
    ]);

    const lic = Array.isArray(rows) ? rows[0] : null;
    if (!lic) {
      return errorResponse('License key not found.', 404);
    }

    const creator = lic.creator_username.trim().toLowerCase();
    if (actor.role !== 'owner') {
      if (actor.role === 'admin') {
        if (!isInDownline(allAccounts, actor.username, creator, true)) {
          return errorResponse('Permission denied: Key is outside your downline.', 403);
        }
      } else if (creator !== actor.username.toLowerCase()) {
        return errorResponse('Permission denied: Sellers can only manage their own keys.', 403);
      }
    }

    const res = await sbRpc<{ success?: boolean; code?: number; error?: string }>('rpc_montage_key_action', {
      p_actor_username: actor.username,
      p_license_key: cleanKey,
      p_action: action
    });

    if (!res?.success) {
      return errorResponse(res?.error || 'Key action failed.', res?.code || 400);
    }
    return jsonResponse({ success: true });
  } catch (err) {
    console.error('POST /api/keys/action error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Key action failed.', 500);
  }
}
