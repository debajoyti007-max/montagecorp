import { mapPermissionsFromDb, normalizeRole, roundMoney } from '../../_lib/portalConfig.js';
import { errorResponse, jsonResponse, readJsonBody, sbRpc } from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{ username?: string; password?: string }>(request);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password) {
      return errorResponse('Username and password are required.', 400);
    }

    const res = await sbRpc<{
      success?: boolean;
      error?: string;
      session_token?: string;
      user?: {
        id: string;
        username: string;
        email?: string;
        role: string;
        balanceUsd?: number | string;
        uplink?: string;
        status?: string;
        permissions?: Record<string, unknown>;
      };
    }>('rpc_montage_login', {
      p_username: username,
      p_password: password
    });

    if (!res?.success || !res.session_token || !res.user) {
      return errorResponse(res?.error || 'Invalid credentials.', 401);
    }

    return jsonResponse({
      success: true,
      sessionToken: res.session_token,
      user: {
        id: res.user.id,
        username: res.user.username,
        email: res.user.email ?? '',
        role: normalizeRole(res.user.role),
        balanceUsd: roundMoney(Number(res.user.balanceUsd) || 0),
        uplink: res.user.uplink ?? 'system',
        status: res.user.status ?? 'ACTIVE',
        permissions: mapPermissionsFromDb(res.user.permissions, res.user.role)
      }
    });
  } catch (err) {
    console.error('POST /api/auth/login failed:', err);
    return errorResponse('Authentication service unavailable.', 500);
  }
}
