// Retry policy for "your turn" email alerts: how long to wait before the next attempt and when to give up.
// Layer: domain (pure rules, no I/O). Decision recorded in ADR-009.

export interface RetrySettings {
  // Delay after the 1st, 2nd, ... failed attempt. The last value repeats for every later attempt.
  delaysMs: number[];
  // Give up (mark FAILED) when this much time has passed since the alert was created.
  giveUpAfterMs: number;
}

// [QA-04] Why: delays 5 s, 15 s, then every 30 s (capped). Every pending alert is retried at
// least every 30 s, so after the provider recovers the next attempt comes within
//   30 s (longest delay) + 2 s (worker poll interval) + send time (< 5 s timeout)  =  < 37 s,
// which is inside the QA-04 target of 60 s. The design's original backoff (..., 2 min, 5 min)
// could wait 185 s after a 5-minute outage (ADR-009).
export const DEFAULT_RETRY_SETTINGS: RetrySettings = {
  delaysMs: [5_000, 15_000, 30_000],
  giveUpAfterMs: 15 * 60 * 1000,
};

export function nextRetryDelayMs(failedAttempts: number, settings: RetrySettings): number {
  const index = Math.min(Math.max(failedAttempts, 1), settings.delaysMs.length) - 1;
  return settings.delaysMs[index];
}

export function shouldGiveUp(createdAt: Date, now: Date, settings: RetrySettings): boolean {
  return now.getTime() - createdAt.getTime() >= settings.giveUpAfterMs;
}
