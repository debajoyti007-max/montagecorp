interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const VALUE_CACHE = new Map<string, CacheEntry<unknown>>();
const INFLIGHT = new Map<string, Promise<unknown>>();

function cacheScope(): string {
  return (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'default').trim().replace(/\/+$/, '');
}

function shouldBypassMemoryCache(): boolean {
  const scope = cacheScope();
  return !scope || scope.includes('mock') || process.env.NODE_ENV === 'test';
}

export async function cachedFetch<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  bypass = false
): Promise<T> {
  if (bypass || shouldBypassMemoryCache()) {
    return loader();
  }

  const scopedKey = `${cacheScope()}::${key}`;
  const now = Date.now();
  const hit = VALUE_CACHE.get(scopedKey);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }

  const inflight = INFLIGHT.get(scopedKey);
  if (inflight) {
    return inflight as Promise<T>;
  }

  const promise = loader()
    .then((val) => {
      VALUE_CACHE.set(scopedKey, { value: val, expiresAt: Date.now() + ttlMs });
      return val;
    })
    .finally(() => {
      INFLIGHT.delete(scopedKey);
    });

  INFLIGHT.set(scopedKey, promise);
  return promise;
}

export function invalidateCacheKey(key: string): void {
  const scopedKey = `${cacheScope()}::${key}`;
  VALUE_CACHE.delete(scopedKey);
}

export function invalidateAllCache(): void {
  VALUE_CACHE.clear();
}
