/**
 * Pure mirror of apps/web/public/sw.js static-shell caching predicate for Vitest verification (AC-049, A5.2).
 */
export function isCacheableStaticPath(
  urlString: string,
  method: string,
  origin: string,
  acceptHeader = "",
  hasRscHeader = false,
): boolean {
  if (method.toUpperCase() !== "GET") return false;
  const url = new URL(urlString, origin);
  if (url.origin !== origin) return false;
  if (url.pathname.startsWith("/api/")) return false;
  if (url.searchParams.has("_rsc") || hasRscHeader) return false;
  if (acceptHeader.includes("text/x-component")) return false;

  return (
    url.pathname === "/offline" ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/_next/static/")
  );
}
