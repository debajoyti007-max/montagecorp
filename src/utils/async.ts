import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Debounces rapidly changing text values (for catalog, account, and key filters).
 * Resets immediately when cleared to empty string so clearing a filter feels instant.
 */
export function useDebouncedValue<T>(value: T, delayMs = 200): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    if (typeof value === 'string' && value === '') {
      setDebounced(value);
      return;
    }
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

/**
 * Provides a short client-side button cooldown to prevent spamming manual refreshes or polls.
 */
export function useActionCooldown(cooldownMs = 4000): { coolingDown: boolean; startCooldown: () => void } {
  const [coolingDown, setCoolingDown] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const startCooldown = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    setCoolingDown(true);
    timerRef.current = window.setTimeout(() => {
      setCoolingDown(false);
      timerRef.current = null;
    }, cooldownMs);
  }, [cooldownMs]);

  return { coolingDown, startCooldown };
}

/**
 * Generates a compact per-attempt idempotency key for mutating browser submissions.
 */
export function createClientIdempotencyKey(prefix = 'mc'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Restricts external client download links to http/https schemes.
 */
export function toSafeHttpUrl(raw?: string): string {
  const val = (raw || '').trim();
  if (!val) return '';
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}
