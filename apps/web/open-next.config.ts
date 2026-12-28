import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

// Every page is the same HTML for everyone; its data comes from /api/v1 (loading-strategy.md). So the Worker answers a
// page with the file made at build time. Without a cache it would render the page again on every visit.
// scripts/cloudflare.mjs puts the files where this cache looks for them. The security headers of next.config.ts are
// still added. Pages that need revalidation or per-user HTML do not fit this cache.
export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
});
