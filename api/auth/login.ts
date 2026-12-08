import { mapPermissionsFromDb, normalizeRole, roundMoney } from '../_lib/portalConfig.js';
import { errorResponse, jsonResponse, readJsonBody, sbRpc } from '../_lib/supabase.js';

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
      user?: {
        id: string;
        username: string;
        email?: string;
        role: string;
        balance?: number | string;
        uplink?: string;
        status?: string;
        permissions?: Record<string, unknown>;
        session_token?: string;
      };
    }>('rpc_rymon_login', {
      p_username: username,
      p_password: password
    });

    if (!res?.success || !res.user?.session_token) {
      return errorResponse(res?.error || 'Invalid credentials.', 401);
    }

    const rawRole = String(res.user.role || 'reseller');
    return jsonResponse({
      success: true,
      sessionToken: res.user.session_token,
      user: {
        id: res.user.id,
        username: res.user.username,
        email: res.user.email ?? '',
        role: normalizeRole(rawRole),
        balance: roundMoney(Number(res.user.balance) || 0),
        uplink: res.user.uplink ?? 'debajoyti',
        status: res.user.status ?? 'ACTIVE',
        permissions: mapPermissionsFromDb(res.user.permissions, rawRole, res.user.username)
      }
    });
  } catch (err) {
    console.error('POST /api/auth/login failed:', err);
    return errorResponse('Authentication service unavailable.', 500);
  }
}
