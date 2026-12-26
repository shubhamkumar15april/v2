import "server-only";
import { safeEqual, signature } from "../platform/crypto";

/** Set by worker/scheduled.ts: `<unix seconds>.<HMAC of "forge-jobs:<unix seconds>" with FORGE_APP_SECRET>`. */
export const JOB_HEADER = "x-forge-jobs";
const MAX_AGE_SECONDS = 300;

export function isSignedJobRequest(header: string | null, now = Date.now()): boolean {
  const match = /^(\d{10})\.([\w-]{43})$/.exec(header ?? "");
  if (!match || Math.abs(now / 1000 - Number(match[1])) > MAX_AGE_SECONDS) return false;
  return safeEqual(match[2]!, signature(`forge-jobs:${match[1]}`));
}
