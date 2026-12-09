import { applyRateLimitHeaders, enforceRateLimit } from '../_lib/rateLimit.js';
import { errorResponse, handleRouteError, jsonResponse, readJsonBody, sbRpc } from '../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  const ipGate = enforceRateLimit(request, {
    bucket: 'v1_verify_key_ip',
    limit: 60,
    windowMs: 60_000,
    message: 'License verification rate limit exceeded. Please retry shortly.'
  });
  if (ipGate.blockedResponse) return ipGate.blockedResponse;

  try {
    const body = await readJsonBody<{ key?: string; license_key?: string; hwid?: string }>(request);
    const cleanKey = (body.key || body.license_key || '').trim().toUpperCase();
    const hwid = (body.hwid || '').trim();

    if (!cleanKey) {
      return applyRateLimitHeaders(errorResponse('License key is required.', 400), ipGate.result);
    }
    if (!hwid || hwid.length > 128 || hwid.includes(',') || !/^[A-Za-z0-9_.:-]+$/.test(hwid)) {
      return applyRateLimitHeaders(errorResponse('Valid comma-free HWID is required.', 400), ipGate.result);
    }

    const keyGate = enforceRateLimit(request, {
      bucket: 'v1_verify_key_target',
      keySuffix: cleanKey,
      limit: 25,
      windowMs: 60_000,
      message: 'Too many verification checks for this license key. Please wait and retry.'
    });
    if (keyGate.blockedResponse) return keyGate.blockedResponse;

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
      return applyRateLimitHeaders(
        errorResponse(res?.error || 'Verification failed.', res?.code || 403),
        keyGate.result
      );
    }

    return applyRateLimitHeaders(
      jsonResponse({
        success: true,
        valid: true,
        key: res.key,
        product: res.product,
        plan: res.plan,
        status: res.status,
        expires_at: res.expires_at ?? null,
        devices_used: Number(res.devices_used) || 0,
        devices_max: Number(res.devices_max) || 1
      }),
      keyGate.result
    );
  } catch (err) {
    return handleRouteError('POST /api/v1/verify_key', err, 'License verification failed.');
  }
}
