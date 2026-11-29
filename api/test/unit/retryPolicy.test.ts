// Unit tests for the alert retry policy (ADR-009). Pure functions, no I/O.
import { describe, expect, it } from 'vitest';
import { DEFAULT_RETRY_SETTINGS, nextRetryDelayMs, shouldGiveUp } from '../../src/domain/retryPolicy';

describe('retry policy (ADR-009)', () => {
  it('waits 5 s, 15 s, then 30 s for every later attempt', () => {
    const delays = [1, 2, 3, 4, 10, 30].map((n) => nextRetryDelayMs(n, DEFAULT_RETRY_SETTINGS));
    expect(delays).toEqual([5_000, 15_000, 30_000, 30_000, 30_000, 30_000]);
  });

  it('never waits longer than 30 s, so recovery is noticed within the 60 s target', () => {
    for (let attempt = 1; attempt <= 100; attempt++) {
      expect(nextRetryDelayMs(attempt, DEFAULT_RETRY_SETTINGS)).toBeLessThanOrEqual(30_000);
    }
  });

  it('gives up 15 minutes after the alert was created, not before', () => {
    const created = new Date('2026-12-01T10:00:00Z');
    expect(shouldGiveUp(created, new Date('2026-12-01T10:14:59Z'), DEFAULT_RETRY_SETTINGS)).toBe(false);
    expect(shouldGiveUp(created, new Date('2026-12-01T10:15:00Z'), DEFAULT_RETRY_SETTINGS)).toBe(true);
  });

  it('accepts custom delays (used by the QA-04 script)', () => {
    const fast = { delaysMs: [1_000, 2_000], giveUpAfterMs: 60_000 };
    expect([1, 2, 3].map((n) => nextRetryDelayMs(n, fast))).toEqual([1_000, 2_000, 2_000]);
  });
});
