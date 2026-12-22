'use strict';

const {
  createRateLimiter,
  DEFAULT_MAX,
  DEFAULT_WINDOW_MS
} = require('../../ReportPage/lib/rate-limit');

describe('ReportPage in-memory rate limiter', () => {
  test('exposes small defaults', () => {
    expect(DEFAULT_MAX).toBe(5);
    expect(DEFAULT_WINDOW_MS).toBe(10 * 60 * 1000);
  });

  test('allows up to the limit, then blocks with a retry delay', () => {
    let now = 1_000_000;
    const limiter = createRateLimiter({ max: 3, windowMs: 60_000, now: () => now });

    expect(limiter.check('203.0.113.1')).toMatchObject({ allowed: true, remaining: 2 });
    expect(limiter.check('203.0.113.1')).toMatchObject({ allowed: true, remaining: 1 });
    expect(limiter.check('203.0.113.1')).toMatchObject({ allowed: true, remaining: 0 });

    const blocked = limiter.check('203.0.113.1');
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBe(60);

    // Still blocked part-way through the window, with a shorter delay.
    now += 25_000;
    const later = limiter.check('203.0.113.1');
    expect(later.allowed).toBe(false);
    expect(later.retryAfterSeconds).toBe(35);
  });

  test('resets after the window ends', () => {
    let now = 0;
    const limiter = createRateLimiter({ max: 1, windowMs: 1_000, now: () => now });

    expect(limiter.check('a').allowed).toBe(true);
    expect(limiter.check('a').allowed).toBe(false);

    now = 999;
    expect(limiter.check('a').allowed).toBe(false);

    now = 1_000;
    expect(limiter.check('a')).toMatchObject({ allowed: true, remaining: 0 });
  });

  test('keeps separate counters per key', () => {
    const limiter = createRateLimiter({ max: 1, windowMs: 1_000 });

    expect(limiter.check('ip-one').allowed).toBe(true);
    expect(limiter.check('ip-one').allowed).toBe(false);
    expect(limiter.check('ip-two').allowed).toBe(true);
    expect(limiter.check('ip-three').allowed).toBe(true);
    expect(limiter.size()).toBe(3);
  });

  test('treats empty or missing keys as one shared bucket', () => {
    const limiter = createRateLimiter({ max: 1, windowMs: 1_000 });
    expect(limiter.check('').allowed).toBe(true);
    expect(limiter.check(undefined).allowed).toBe(false);
  });

  test('prunes expired entries when the map reaches its cap', () => {
    let now = 0;
    const limiter = createRateLimiter({ max: 2, windowMs: 1_000, maxEntries: 3, now: () => now });

    limiter.check('a');
    limiter.check('b');
    limiter.check('c');
    expect(limiter.size()).toBe(3);

    now = 2_000;
    // All three old windows have expired; only the new key should remain.
    expect(limiter.check('d').allowed).toBe(true);
    expect(limiter.size()).toBe(1);

    // Even without expiry, the map never grows past the cap.
    limiter.check('e');
    limiter.check('f');
    limiter.check('g');
    expect(limiter.size()).toBeLessThanOrEqual(3);
  });

  test('reset clears all counters', () => {
    const limiter = createRateLimiter({ max: 1, windowMs: 1_000 });
    limiter.check('a');
    expect(limiter.check('a').allowed).toBe(false);
    limiter.reset();
    expect(limiter.size()).toBe(0);
    expect(limiter.check('a').allowed).toBe(true);
  });
});
