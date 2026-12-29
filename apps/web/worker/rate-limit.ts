// Request limits kept by Cloudflare rather than in this Worker's memory, so they hold across every Worker instance in a
// location (the API's own burst limits count per process). They are deliberately no tighter than the API's: a gym's
// whole team shares one address. The counts are approximate and per Cloudflare location, so this is a flood brake in
// front of the exact limits, not a replacement for them.
import { problem } from "./problem";

/** Cloudflare's rate limiting binding (`ratelimits` in wrangler.jsonc). */
export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface RateLimitEnv {
  /** Sign-in attempts per client address. */
  FORGE_AUTH_LIMITER?: RateLimiter;
  /** All API calls per client address. */
  FORGE_API_LIMITER?: RateLimiter;
}

const SIGN_IN_PATHS = new Set([
  "/api/v1/auth/login",
  "/api/v1/auth/mfa/challenge",
  "/api/v1/auth/otp",
  "/api/v1/auth/otp/verify",
  "/api/v1/auth/recovery",
  "/api/v1/auth/recovery/confirm",
  "/api/v1/auth/invitations/lookup",
  "/api/v1/auth/invitations/accept",
  "/api/v1/setup",
]);

/** 429 when the address is over a limit, else null. A missing binding or a limiter failure never blocks a request. */
export async function edgeRateLimit(request: Request, env: RateLimitEnv): Promise<Response | null> {
  const address = request.headers.get("cf-connecting-ip");
  if (!address) return null;
  const { pathname } = new URL(request.url);
  const signIn = request.method === "POST" && SIGN_IN_PATHS.has(pathname.replace(/\/+$/, "").toLowerCase());
  const limiters = [signIn ? env.FORGE_AUTH_LIMITER : undefined, env.FORGE_API_LIMITER];
  try {
    for (const limiter of limiters) {
      if (limiter && !(await limiter.limit({ key: address })).success) {
        return problem(
          429,
          "rate-limit-exceeded",
          "Too many requests. Please slow down and try again shortly.",
          pathname,
          {
            "Retry-After": "60",
          },
        );
      }
    }
  } catch (error) {
    console.error("Edge rate limiter failed", error instanceof Error ? error.message : String(error));
  }
  return null;
}
