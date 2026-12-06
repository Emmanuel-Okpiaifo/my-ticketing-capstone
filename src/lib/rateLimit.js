import { DomainError } from '../domain/errors.js';

export function createRateLimiter({ max, windowMs, now = Date.now } = {}) {
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new TypeError('max must be a positive safe integer.');
  }
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new TypeError('windowMs must be a positive safe integer.');
  }
  if (typeof now !== 'function') {
    throw new TypeError('now must be a function.');
  }

  const hits = new Map();
  return {
    hit(key) {
      if (typeof key !== 'string' || key.length === 0) {
        throw new TypeError('Rate-limit key must be a non-empty string.');
      }
      const timestamp = now();
      if (!Number.isFinite(timestamp)) {
        throw new TypeError('Rate-limit clock must return a finite timestamp.');
      }
      for (const [storedKey, entry] of hits) {
        if (timestamp >= entry.startedAt + windowMs) {
          hits.delete(storedKey);
        }
      }

      let entry = hits.get(key);
      if (!entry || timestamp >= entry.startedAt + windowMs) {
        entry = { startedAt: timestamp, count: 0 };
        hits.set(key, entry);
      }
      if (entry.count >= max) {
        const error = new DomainError('Too many requests. Try again later.', 'RATE_LIMITED');
        error.retryAfterSeconds = Math.max(
          1,
          Math.ceil((entry.startedAt + windowMs - timestamp) / 1000),
        );
        throw error;
      }
      entry.count += 1;
    },
  };
}
