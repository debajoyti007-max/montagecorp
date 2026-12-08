import { extractBearerToken, jsonResponse, sbFetch } from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  const token = extractBearerToken(request);
  if (token) {
    try {
      await sbFetch(`/rest/v1/montage_sessions?session_token=eq.${encodeURIComponent(token)}`, {
        method: 'DELETE'
      });
    } catch (err) {
      console.error('POST /api/auth/logout cleanup warning:', err);
    }
  }
  return jsonResponse({ success: true });
}
