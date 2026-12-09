import { mapPermissionsFromDb, normalizeRole, roundMoney } from '../../_lib/portalConfig.js';
import { enforceRateLimit, releaseRateLimitHit } from '../../_lib/rateLimit.js';
import { errorResponse, handleRouteError, jsonResponse, readJsonBody, sbRpc } from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{ username?: string; password?: string }>(request);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password) {
      return errorResponse('Username and password are required.', 400);
    }

    const ipGate = enforceRateLimit(request, {
      bucket: 'auth_login_ip',
      scope: 'ip',
      limit: 30,
      windowMs: 10 * 60_000,
      message: 'Too many sign-in attempts from your network. Please wait a few minutes before retrying.'
    });
    if (ipGate.blockedResponse) return ipGate.blockedResponse;

    const usernameLower = username.toLowerCase();
    const ipUserGate = enforceRateLimit(request, {
      bucket: 'auth_login_ip_user',
      keySuffix: usernameLower,
      scope: 'ip+key',
      limit: 6,
      windowMs: 5 * 60_000,
      message: 'Too many failed sign-in attempts for this account from your network. Please wait a few minutes.'
    });
    if (ipUserGate.blockedResponse) return ipUserGate.blockedResponse;

    const globalUserGate = enforceRateLimit(request, {
      bucket: 'auth_login_user_global',
      keySuffix: usernameLower,
      scope: 'key',
      limit: 90,
      windowMs: 10 * 60_000,
      message: 'Account sign-in temporarily throttled due to repeated failed attempts. Please wait before retrying.'
    });
    if (globalUserGate.blockedResponse) return globalUserGate.blockedResponse;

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

    releaseRateLimitHit(request, { bucket: 'auth_login_ip', scope: 'ip' });
    releaseRateLimitHit(request, { bucket: 'auth_login_ip_user', keySuffix: usernameLower, scope: 'ip+key' });
    releaseRateLimitHit(request, { bucket: 'auth_login_user_global', keySuffix: usernameLower, scope: 'key' });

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
    return handleRouteError('POST /api/auth/login', err, 'Authentication service unavailable.', 500);
  }
}
