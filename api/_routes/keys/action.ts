import {
  errorResponse,
  handleRouteError,
  jsonResponse,
  readJsonBody,
  resolveSessionAccount,
  sbFetch,
  sbRpc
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

    const isOwner = actor.role === 'owner';
    if (action === 'reset_hwid' && !isOwner && !actor.permissions.deviceReset) {
      return errorResponse('Permission denied: Device Reset is disabled on this account.', 403);
    }
    if ((action === 'ban' || action === 'unban' || action === 'delete') && !isOwner && !actor.permissions.resetKeys) {
      return errorResponse('Permission denied for key moderation.', 403);
    }
    if (action === 'pause' && !isOwner && !actor.permissions.resetKeys && !actor.permissions.keyHistory) {
      return errorResponse('Permission denied for key moderation.', 403);
    }

    const rows = await sbFetch<{ creator_username: string }[]>(
      `/rest/v1/montage_licenses?license_key=eq.${encodeURIComponent(cleanKey)}&select=creator_username&limit=1`
    );

    const lic = Array.isArray(rows) ? rows[0] : null;
    if (!lic) {
      return errorResponse('License key not found.', 404);
    }

    const creator = lic.creator_username.trim().toLowerCase();
    if (!isOwner && creator !== actor.username.toLowerCase()) {
      return errorResponse('Permission denied: Sellers can only manage their own keys.', 403);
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
    return handleRouteError('POST /api/keys/action', err, 'Key action failed.', 500, true);
  }
}
