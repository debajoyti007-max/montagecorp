import { OWNER_PERMISSIONS } from '../../_lib/portalConfig.js';
import { errorResponse, jsonResponse, readJsonBody, sbRpc, timingSafeEqualStr } from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const setupKeyEnv = (process.env.MONTAGE_SETUP_KEY || '').trim();
    if (!setupKeyEnv) {
      return errorResponse('Web owner setup is disabled. Use CLI `npm run create-owner` or configure MONTAGE_SETUP_KEY.', 403);
    }

    const body = await readJsonBody<{
      setupKey?: string;
      username?: string;
      email?: string;
      password?: string;
    }>(request);

    if (!body.setupKey || !timingSafeEqualStr(body.setupKey.trim(), setupKeyEnv)) {
      return errorResponse('Invalid setup key.', 403);
    }

    const res = await sbRpc<{ success?: boolean; error?: string; username?: string }>('rpc_montage_create_account', {
      p_actor_username: '',
      p_username: typeof body.username === 'string' ? body.username.trim() : '',
      p_password: typeof body.password === 'string' ? body.password : '',
      p_email: typeof body.email === 'string' ? body.email.trim() : '',
      p_role: 'owner',
      p_initial_balance: 0,
      p_permissions: OWNER_PERMISSIONS
    });

    if (!res?.success) {
      return errorResponse(res?.error || 'Owner setup failed.', 400);
    }

    return jsonResponse({ success: true, username: res.username });
  } catch (err) {
    console.error('POST /api/auth/setup-owner failed:', err);
    return errorResponse('Owner setup service error.', 500);
  }
}
