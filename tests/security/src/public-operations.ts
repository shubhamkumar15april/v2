/**
 * The only operations reachable without a session. Every other operation in packages/api-contract/openapi.json must
 * answer an anonymous caller with 401. Adding an entry here is a security decision: it needs a reviewer from
 * .github/CODEOWNERS and a test that covers how the operation authenticates its caller instead (signature, token).
 */
export const publicOperations: ReadonlyArray<{ method: string; path: string; why: string }> = [
  { method: "GET", path: "/api/v1/health", why: "liveness probe for the proxy and monitors" },
  { method: "GET", path: "/api/v1/session", why: "anonymous probe that mints the CSRF token" },
  { method: "POST", path: "/api/v1/setup", why: "first-run owner creation; needs the one-time setup token" },
  { method: "POST", path: "/api/v1/auth/login", why: "sign-in; throttled per IP and per account" },
  { method: "POST", path: "/api/v1/auth/mfa/challenge", why: "second sign-in step; needs the challenge token" },
  {
    method: "POST",
    path: "/api/v1/auth/otp",
    why: "asks for a sign-in code; throttled, same answer for every address",
  },
  {
    method: "POST",
    path: "/api/v1/auth/otp/verify",
    why: "sign-in by emailed code; throttled, counts toward the lock",
  },
  {
    method: "POST",
    path: "/api/v1/auth/recovery",
    why: "asks for a recovery code; throttled, same answer for every address",
  },
  { method: "POST", path: "/api/v1/auth/recovery/confirm", why: "new password; needs the single-use emailed code" },
  { method: "POST", path: "/api/v1/auth/invitations/lookup", why: "needs the single-use, expiring invitation token" },
  { method: "POST", path: "/api/v1/auth/invitations/accept", why: "needs the single-use, expiring invitation token" },
  { method: "POST", path: "/api/v1/webhooks/payments/{branchId}", why: "payment provider callback; HMAC-signed" },
  {
    method: "POST",
    path: "/api/v1/webhooks/media/{token}",
    why: "Bunny Stream callback; unguessable token, payload ignored (status re-read from Bunny)",
  },
];

export const isPublic = (method: string, path: string) =>
  publicOperations.some((op) => op.method === method.toUpperCase() && op.path === path);
