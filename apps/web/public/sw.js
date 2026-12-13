/*
 * Forge Minimal Standards-Based Service Worker (Part 1 A5.2, ADR-003).
 * - Static-shell-only caching (/offline, manifest, icons, /_next/static/*).
 * - NEVER caches /api/*, RSC payloads (?_rsc), or authenticated HTML routes.
 * - Activates updates cleanly on next navigation without disrupting active forms.
 */

const CACHE_NAME = "forge-static-shell-v5";
const STATIC_ASSETS = [
  "/offline",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

function isCacheableStaticRequest(requestUrl, requestMethod, acceptHeader, hasRscHeader) {
  if (requestMethod !== "GET") return false;
  const url = new URL(requestUrl);
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith("/api/")) return false;
  if (url.searchParams.has("_rsc") || hasRscHeader) return false;
  if (acceptHeader && acceptHeader.includes("text/x-component")) return false;

  return (
    url.pathname === "/offline" ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/_next/static/")
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith("forge-static-shell-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const acceptHeader = request.headers.get("Accept") || "";
  const hasRscHeader = request.headers.has("RSC");

  if (request.mode === "navigate") {
    // The navigation request itself determines whether the network is reachable.
    event.respondWith(
      fetch(request).catch(async (err) => {
        const cache = await caches.open(CACHE_NAME);
        const offline = await cache.match("/offline");
        if (offline) return offline;
        throw err;
      })
    );
    return;
  }

  if (!isCacheableStaticRequest(request.url, request.method, acceptHeader, hasRscHeader)) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok && response.type === "basic") {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      });
    })
  );
});
