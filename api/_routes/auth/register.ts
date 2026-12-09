import { DEFAULT_BUYER_PERMISSIONS, sanitizeBuyerPermissions } from '../../_lib/portalConfig.js';
import { errorResponse, jsonResponse, readJsonBody, sbFetch, sbRpc } from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{
      username?: string;
      email?: string;
      password?: string;
    }>(request);

    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !email || password.length < 6) {
      return errorResponse('Valid username, email, and password (min 6 characters) are required.', 400);
    }

    const emailClaimKey = `signup_email:${email}`;
    let emailClaimed = false;
    try {
      await sbFetch('/rest/v1/montage_idempotency', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          idem_key: emailClaimKey,
          actor_username: username,
          response_json: { email }
        })
      });
      emailClaimed = true;
    } catch {
      // Another registration with the same normalized email won or already exists
      return errorResponse('An account with this email already exists.', 409);
    }

    const res = await sbRpc<{
      success?: boolean;
      error?: string;
      session_token?: string;
      user?: Record<string, unknown>;
    }>('rpc_montage_register_buyer', {
      p_username: username,
      p_email: email,
      p_password: password
    });

    if (!res?.success || !res.session_token) {
      if (emailClaimed && !(res?.error || '').toLowerCase().includes('email')) {
        await sbFetch(`/rest/v1/montage_idempotency?idem_key=eq.${encodeURIComponent(emailClaimKey)}`, {
          method: 'DELETE',
          headers: { Prefer: 'return=minimal' }
        }).catch(() => {});
      }
      return errorResponse(res?.error || 'Registration failed.', 400);
    }

    const newUserId = typeof res.user?.id === 'string' ? res.user.id : '';
    const buyerPerms = sanitizeBuyerPermissions(DEFAULT_BUYER_PERMISSIONS);
    if (newUserId) {
      await sbFetch(`/rest/v1/montage_accounts?id=eq.${encodeURIComponent(newUserId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ permissions: buyerPerms })
      }).catch(() => {});
    }

    return jsonResponse({
      success: true,
      sessionToken: res.session_token,
      user: {
        ...(res.user ?? {}),
        permissions: { ...DEFAULT_BUYER_PERMISSIONS }
      }
    });
  } catch (err) {
    console.error('POST /api/auth/register error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Registration error.', 500);
  }
}
