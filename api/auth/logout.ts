import { extractBearerToken, jsonResponse, sbRpc } from '../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  const token = extractBearerToken(request);
  if (token) {
    try {
      await sbRpc('rpc_rymon_logout', { p_session_token: token });
    } catch (err) {
      console.error('rpc_rymon_logout warning:', err);
    }
  }
  return jsonResponse({ success: true });
}
