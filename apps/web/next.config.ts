import type { NextConfig } from "next";
import { securityHeaderRules } from "./security-headers";

const isDev = process.env.NODE_ENV !== "production";

/**
 * FORGE_RENDER_MODE (ADR 0005): `server` (default) builds the SSR app with the legacy BFF route handlers (OpenNext
 * on Cloudflare, or the Docker image); `static` builds a plain export to `out/` served by Cloudflare static assets,
 * with `/api/*` sent to the Forge API by the Worker. Route handlers are `.ts` files, so static mode compiles `.tsx`
 * pages only (two extensions: Next 16 serializes a one-item list to a string and fails), and headers come from public/_headers (generated from the same security-headers.ts).
 */
const renderMode = process.env.FORGE_RENDER_MODE === "static" ? "static" : "server";

const nextConfig: NextConfig = {
  ...(process.env.FORGE_NEXT_DIST_DIR ? { distDir: process.env.FORGE_NEXT_DIST_DIR } : {}),
  // Docker image (infra/docker/Dockerfile.web) only; OpenNext/Cloudflare and dev builds are unaffected.
  ...(renderMode === "server" && process.env.FORGE_NEXT_OUTPUT === "standalone"
    ? { output: "standalone" as const }
    : {}),
  ...(renderMode === "static"
    ? { output: "export" as const, pageExtensions: ["tsx", "jsx"], images: { unoptimized: true } }
    : {
        async headers() {
          return securityHeaderRules(isDev);
        },
      }),
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  reactStrictMode: true,
  poweredByHeader: false,
};

export default nextConfig;
