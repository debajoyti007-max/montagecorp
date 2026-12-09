import crypto from 'node:crypto';

export interface RateLimitRule {
  bucket: string;
  limit: number;
  windowMs: number;
  message?: string;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetEpochSeconds: number;
  retryAfterSeconds: number;
}

const MAX_BUCKETS = 8000;
const MAX_AUTH_BUCKETS = 25000;
const SLIDING_WINDOWS = new Map<string, number[]>();
const AUTH_SLIDING_WINDOWS = new Map<string, number[]>();
const DUPLICATE_COOLDOWNS = new Map<string, number>();
const LAST_PRUNE_INTERVAL_MS = 30_000;
let lastPruneAt = 0;

function isSecurityBucket(bucket: string): boolean {
  return bucket.startsWith('auth_');
}

function pruneBuckets(now: number, maxWindowMs: number): void {
  if (now - lastPruneAt < LAST_PRUNE_INTERVAL_MS) {
    return;
  }
  lastPruneAt = now;
  const cutoff = now - maxWindowMs;
  for (const [k, hits] of SLIDING_WINDOWS.entries()) {
    const newest = hits.length > 0 ? hits[hits.length - 1] : 0;
    if (newest <= cutoff) {
      SLIDING_WINDOWS.delete(k);
    }
  }
  while (SLIDING_WINDOWS.size >= MAX_BUCKETS) {
    const oldestKey = SLIDING_WINDOWS.keys().next().value;
    if (!oldestKey) break;
    SLIDING_WINDOWS.delete(oldestKey);
  }
  for (const [k, hits] of AUTH_SLIDING_WINDOWS.entries()) {
    const newest = hits.length > 0 ? hits[hits.length - 1] : 0;
    if (newest <= cutoff) {
      AUTH_SLIDING_WINDOWS.delete(k);
    }
  }
  if (AUTH_SLIDING_WINDOWS.size >= MAX_AUTH_BUCKETS) {
    for (const [k, hits] of AUTH_SLIDING_WINDOWS.entries()) {
      if (AUTH_SLIDING_WINDOWS.size < MAX_AUTH_BUCKETS) break;
      if (hits.length < 4) {
        AUTH_SLIDING_WINDOWS.delete(k);
      }
    }
  }
  for (const [k, expiresAt] of DUPLICATE_COOLDOWNS.entries()) {
    if (expiresAt <= now) {
      DUPLICATE_COOLDOWNS.delete(k);
    }
  }
  while (DUPLICATE_COOLDOWNS.size >= MAX_BUCKETS) {
    const oldestKey = DUPLICATE_COOLDOWNS.keys().next().value;
    if (!oldestKey) break;
    DUPLICATE_COOLDOWNS.delete(oldestKey);
  }
}

/**
 * Extracts a privacy-safe client IP fingerprint from trusted proxy headers.
 * Prefers Vercel's un-spoofable edge header when deployed on Vercel.
 */
export function getClientIpFingerprint(request: Request): string {
  // Prefer Vercel edge-verified header; avoid spoofable headers unless ingress sets them.
  const candidates = [
    request.headers.get('x-vercel-forwarded-for'),
    request.headers.get('x-real-ip'),
    request.headers.get('x-forwarded-for')
  ];

  let rawIp = '';
  for (const cand of candidates) {
    if (!cand) continue;
    const first = cand.split(',')[0]?.trim() || '';
    if (first && first.length <= 64) {
      rawIp = first;
      break;
    }
  }

  if (!rawIp) return 'ip_local';
  return `ip_${crypto.createHash('sha256').update(rawIp).digest('hex').slice(0, 16)}`;
}

/**
 * Evaluates and records a hit in an in-memory sliding-window rate limiter.
 */
export function consumeRateLimit(
  params: RateLimitRule & { key: string; record?: boolean }
): RateLimitResult {
  const now = Date.now();
  const limit = Math.max(1, Math.floor(params.limit));
  const windowMs = Math.max(1000, Math.floor(params.windowMs));
  pruneBuckets(now, Math.max(windowMs, 15 * 60_000));

  const mapStore = isSecurityBucket(params.bucket) ? AUTH_SLIDING_WINDOWS : SLIDING_WINDOWS;
  const mapKey = `${params.bucket}:${params.key}`;
  const cutoff = now - windowMs;
  const existing = mapStore.get(mapKey) ?? [];
  const activeHits = existing.filter((ts) => ts > cutoff);

  if (activeHits.length >= limit) {
    mapStore.delete(mapKey);
    mapStore.set(mapKey, activeHits);
    const oldestActive = activeHits[0] ?? now;
    const resetMs = Math.max(1000, oldestActive + windowMs - now);
    const retryAfterSeconds = Math.max(1, Math.ceil(resetMs / 1000));
    return {
      allowed: false,
      limit,
      remaining: 0,
      resetEpochSeconds: Math.ceil((now + resetMs) / 1000),
      retryAfterSeconds
    };
  }

  if (params.record !== false) {
    activeHits.push(now);
  }
  mapStore.delete(mapKey);
  mapStore.set(mapKey, activeHits);

  const oldestActive = activeHits[0] ?? now;
  const resetEpochSeconds = Math.ceil((oldestActive + windowMs) / 1000);
  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - activeHits.length),
    resetEpochSeconds,
    retryAfterSeconds: 0
  };
}

export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  return {
    'X-RateLimit-Limit': String(result.limit),
    'X-RateLimit-Remaining': String(result.remaining),
    'X-RateLimit-Reset': String(result.resetEpochSeconds),
    ...(result.allowed ? {} : { 'Retry-After': String(result.retryAfterSeconds) })
  };
}

export function createRateLimitResponse(result: RateLimitResult, message?: string): Response {
  const waitMsg =
    message ||
    `Too many requests. Please wait ${result.retryAfterSeconds} second${result.retryAfterSeconds === 1 ? '' : 's'} and try again.`;
  return new Response(
    JSON.stringify({
      success: false,
      error: waitMsg,
      retryAfterSeconds: result.retryAfterSeconds
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...rateLimitHeaders(result)
      }
    }
  );
}

export function hashRateLimitSuffix(suffix: string): string {
  return crypto.createHash('sha256').update(suffix).digest('hex').slice(0, 32);
}

export function resolveRateLimitKey(
  request: Request,
  rule: { keySuffix?: string; scope?: 'ip' | 'key' | 'ip+key' }
): string {
  const scope = rule.scope ?? (rule.keySuffix ? 'key' : 'ip');
  if (scope === 'key' && rule.keySuffix) {
    return hashRateLimitSuffix(rule.keySuffix);
  }
  if (scope === 'ip+key' && rule.keySuffix) {
    return `${getClientIpFingerprint(request)}:${hashRateLimitSuffix(rule.keySuffix)}`;
  }
  return getClientIpFingerprint(request);
}

function normalizeBurstKey(key: string): string {
  return key.length <= 96 ? key : `burst_${hashRateLimitSuffix(key)}`;
}

export function enforceRateLimit(
  request: Request,
  rule: RateLimitRule & { keySuffix?: string; scope?: 'ip' | 'key' | 'ip+key'; record?: boolean }
): { result: RateLimitResult; blockedResponse: Response | null } {
  const fullKey = resolveRateLimitKey(request, rule);
  const result = consumeRateLimit({
    bucket: rule.bucket,
    key: fullKey,
    limit: rule.limit,
    windowMs: rule.windowMs,
    record: rule.record
  });
  return {
    result,
    blockedResponse: result.allowed ? null : createRateLimitResponse(result, rule.message)
  };
}

export function applyRateLimitHeaders(response: Response, result: RateLimitResult): Response {
  const headers = new Headers(response.headers);
  const meta = rateLimitHeaders(result);
  for (const [k, v] of Object.entries(meta)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export function guardDuplicateBurst(key: string, cooldownMs = 1500): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  pruneBuckets(now, 15 * 60_000);
  const normKey = normalizeBurstKey(key);
  const existing = DUPLICATE_COOLDOWNS.get(normKey) ?? 0;
  if (existing > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((existing - now) / 1000))
    };
  }
  DUPLICATE_COOLDOWNS.delete(normKey);
  DUPLICATE_COOLDOWNS.set(normKey, now + Math.max(250, cooldownMs));
  return { allowed: true, retryAfterSeconds: 0 };
}

export function releaseLastRateLimitHit(bucket: string, key: string): void {
  const mapStore = isSecurityBucket(bucket) ? AUTH_SLIDING_WINDOWS : SLIDING_WINDOWS;
  const mapKey = `${bucket}:${key}`;
  const existing = mapStore.get(mapKey);
  if (!existing || existing.length === 0) return;
  existing.pop();
  if (existing.length === 0) {
    mapStore.delete(mapKey);
  }
}

export function releaseRateLimitHit(
  request: Request,
  rule: { bucket: string; keySuffix?: string; scope?: 'ip' | 'key' | 'ip+key' }
): void {
  releaseLastRateLimitHit(rule.bucket, resolveRateLimitKey(request, rule));
}

export function clearDuplicateBurst(key: string): void {
  DUPLICATE_COOLDOWNS.delete(normalizeBurstKey(key));
}

export function resetRateLimitsForTests(): void {
  SLIDING_WINDOWS.clear();
  AUTH_SLIDING_WINDOWS.clear();
  DUPLICATE_COOLDOWNS.clear();
  lastPruneAt = 0;
}
