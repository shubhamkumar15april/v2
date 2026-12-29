/** The caller's address, or "direct" when nothing trustworthy names it. */
export function clientAddress(request: Pick<Request, "headers">): string {
  // CF-Connecting-IP is only trusted when running on Cloudflare Workers.
  const isCloudflare = Boolean((globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")]);
  const cfIp = isCloudflare ? request.headers.get("cf-connecting-ip")?.trim() || null : null;
  // Outside Cloudflare, only trust X-Forwarded-For (rightmost hop added by proxy) when FORGE_TRUST_PROXY=true.
  const trustProxy = !isCloudflare && process.env.FORGE_TRUST_PROXY?.trim().toLowerCase() === "true";
  const forwardedHops = trustProxy
    ? (request.headers.get("x-forwarded-for") ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
    : [];
  const proxyIp = forwardedHops.at(-1) ?? null;
  return cfIp ?? proxyIp ?? "direct";
}
