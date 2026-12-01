/** Exponential backoff with symmetric jitter: min(cap, base·2^attempt) · (1 ± jitter). `rand` is injectable for tests. */
export function backoffDelay(
  attempt: number,
  { baseMs, capMs, jitter }: { baseMs: number; capMs: number; jitter: number },
  rand: () => number = Math.random,
): number {
  const raw = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
  const factor = 1 - jitter + 2 * jitter * rand();
  return Math.round(raw * factor);
}

/** Delay before retry number `attempt` (0-based) following a fixed schedule, then a fixed interval. */
export function scheduleDelay(
  attempt: number,
  schedule: readonly number[],
  everyAfterMs: number,
  jitter = 0,
  rand: () => number = Math.random,
): number {
  const base = attempt < schedule.length ? schedule[attempt]! : everyAfterMs;
  if (base === 0 || jitter === 0) return base;
  return Math.round(base * (1 - jitter + 2 * jitter * rand()));
}
