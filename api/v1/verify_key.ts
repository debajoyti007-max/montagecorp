import { errorResponse, jsonResponse, readJsonBody, sbRpc } from '../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJsonBody<{ key?: string; license_key?: string; hwid?: string }>(request);
    const cleanKey = (body.key || body.license_key || '').trim().toUpperCase();
    const hwid = (body.hwid || '').trim();

    if (!cleanKey) {
      return errorResponse('License key is required.', 400);
    }
    if (!hwid || hwid.length > 128 || hwid.includes(',') || !/^[A-Za-z0-9_.:-]+$/.test(hwid)) {
      return errorResponse('Valid comma-free HWID is required.', 400);
    }

    const res = await sbRpc<{
      success?: boolean;
      code?: number;
      error?: string;
      valid?: boolean;
      key?: string;
      product?: string;
      plan?: string;
      status?: string;
      expires_at?: string | null;
      devices_used?: number;
      devices_max?: number;
    }>('rpc_montage_verify_license', {
      p_license_key: cleanKey,
      p_hwid: hwid
    });

    if (!res?.success) {
      return errorResponse(res?.error || 'Verification failed.', res?.code || 403);
    }

    return jsonResponse({
      success: true,
      valid: true,
      key: res.key,
      product: res.product,
      plan: res.plan,
      status: res.status,
      expires_at: res.expires_at ?? null,
      devices_used: Number(res.devices_used) || 0,
      devices_max: Number(res.devices_max) || 1
    });
  } catch (err) {
    console.error('POST /api/v1/verify_key error:', err);
    return errorResponse('License verification failed.', 500);
  }
}
