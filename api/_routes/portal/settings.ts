import {
  errorResponse,
  handleRouteError,
  jsonResponse,
  readJsonBody,
  resolveSessionAccount,
  sbRpc
} from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor) {
      return errorResponse('Unauthorized: Please sign in again.', 401);
    }

    const body = await readJsonBody<{
      type?: 'shop_bot' | 'rotate_api_key' | 'password';
      newPassword?: string;
    }>(request);

    if (body.type === 'shop_bot') {
      return errorResponse('Telegram bot integration is disabled.', 403);
    }

    if (body.type === 'rotate_api_key') {
      return errorResponse('API key portal access is disabled for web accounts.', 403);
    }

    if (body.type === 'password') {
      const nextPass = typeof body.newPassword === 'string' ? body.newPassword : '';
      if (nextPass.length < 4) {
        return errorResponse('Password must be at least 4 characters.', 400);
      }
      const rpcRes = await sbRpc<{ success?: boolean; error?: string }>('rpc_montage_update_password', {
        p_username: actor.username,
        p_new_password: nextPass,
        p_keep_session: actor.sessionToken
      });
      if (!rpcRes?.success) {
        return errorResponse(rpcRes?.error || 'Password update failed.', 400);
      }
      return jsonResponse({ success: true });
    }

    return errorResponse('Unsupported settings update type.', 400);
  } catch (err) {
    return handleRouteError('POST /api/portal/settings', err, 'Settings update failed.', 500, true);
  }
}
