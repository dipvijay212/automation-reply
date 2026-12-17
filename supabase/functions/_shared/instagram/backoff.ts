const MINUTE = 60 * 1000;
const FIRST = MINUTE;
const LONGEST = 60 * MINUTE;

/**
 * When to try again: about 1, 4, 16 ... minutes, at most an hour. A random part
 * of up to half keeps jobs that failed together from coming back together.
 * Never earlier than Meta asked for (`waitMinutes`).
 */
export function retryTime(
  now: Date,
  attempt: number,
  waitMinutes = 0,
  random: () => number = Math.random,
): string {
  const step = Math.min(FIRST * 4 ** (Math.max(attempt, 1) - 1), LONGEST);
  const jittered = step / 2 + (step / 2) * random();
  return new Date(now.getTime() + waitMinutes * MINUTE + jittered).toISOString();
}
