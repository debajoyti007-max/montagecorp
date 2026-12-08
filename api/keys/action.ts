import {
  errorResponse,
  isRootOwner,
  jsonResponse,
  readJsonBody,
  resolveSessionAccount,
  sbRpc
} from '../_lib/supabase.ts';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor) {
      return errorResponse('Unauthorized: Please sign in again.', 401);
    }

    const body = await readJsonBody<{
      action?: 'pause' | 'reset_hwid' | 'ban' | 'unban' | 'delete';
      licenseKey?: string;
    }>(request);

    const action = body.action;
    const licenseKey = typeof body.licenseKey === 'string' ? body.licenseKey.trim().toUpperCase() : '';
    if (!licenseKey) {
      return errorResponse('License key is required.', 400);
    }

    const privileged = isRootOwner(actor) || actor.role === 'owner' || actor.role === 'admin';

    if (action === 'pause') {
      if (!privileged && !actor.permissions.keyHistory) {
        return errorResponse('Permission denied for key moderation.', 403);
      }
      const res = await sbRpc<{ success?: boolean; message?: string; error?: string }>('rpc_rymon_toggle_pause_key', {
        p_license_key: licenseKey,
        p_requester: actor.username,
        p_session_token: actor.sessionToken
      });
      if (!res?.success) return errorResponse(res?.message || res?.error || 'Failed toggling pause state.', 400);
      return jsonResponse({ success: true });
    }

    if (action === 'reset_hwid') {
      if (!privileged && !actor.permissions.deviceReset) {
        return errorResponse('Permission denied: Device Reset is disabled on this account.', 403);
      }
      const res = await sbRpc<{ success?: boolean; message?: string; error?: string }>('rpc_rymon_reset_hwid', {
        p_license_key: licenseKey,
        p_actor_username: actor.username,
        p_session_token: actor.sessionToken
      });
      if (!res?.success) return errorResponse(res?.message || res?.error || 'HWID reset failed.', 400);
      return jsonResponse({ success: true });
    }

    if (action === 'ban' || action === 'unban') {
      if (!privileged && !actor.permissions.resetKeys) {
        return errorResponse('Permission denied for key ban moderation.', 403);
      }
      const res = await sbRpc<{ success?: boolean; message?: string; error?: string }>('rpc_rymon_ban_unban', {
        p_target: licenseKey,
        p_type: 'key',
        p_action: action,
        p_actor_username: actor.username,
        p_session_token: actor.sessionToken
      });
      if (!res?.success) return errorResponse(res?.message || res?.error || `Failed to ${action} key.`, 400);
      return jsonResponse({ success: true });
    }

    if (action === 'delete') {
      if (!privileged && !actor.permissions.resetKeys) {
        return errorResponse('Permission denied for key deletion.', 403);
      }
      const res = await sbRpc<{ success?: boolean; error?: string; message?: string }>('rpc_rymon_delete_single_key', {
        p_license_key: licenseKey,
        p_session_token: actor.sessionToken
      });
      if (!res?.success) return errorResponse(res?.error || res?.message || 'Failed to delete key.', 400);
      return jsonResponse({ success: true });
    }

    return errorResponse('Unsupported key action.', 400);
  } catch (err) {
    console.error('POST /api/keys/action error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Key action failed.', 500);
  }
}
