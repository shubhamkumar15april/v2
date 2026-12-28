/** Small helpers of the demo's sample answers. */
export const DAY_MS = 86_400_000;

/** The day `offset` days from today at the demo branch, `YYYY-MM-DD`. */
export function day(offset = 0): string {
  return new Date(Date.now() + 330 * 60_000 + offset * DAY_MS).toISOString().slice(0, 10);
}

export const id = (prefix: string, n: number) => `${prefix}_${String(n).padStart(2, "0")}`;
