import type { NextConfig } from "next";
import path from "node:path";
import { AppSplitGuard, appTarget, requireDemoCopy } from "./app-target";
import { securityHeaderRules } from "./security-headers";

const isDev = process.env.NODE_ENV !== "production";

/**
 * FORGE_RENDER_MODE (ADR 0005): `server` (default) builds the SSR app with the legacy BFF route handlers (OpenNext
 * on Cloudflare, or the Docker image); `static` builds a plain export to `out/` served by Cloudflare static assets,
 * with `/api/*` sent to the Forge API by the Worker. Route handlers are `.ts` files, so static mode compiles `.tsx`
 * pages only (two extensions: Next 16 serializes a one-item list to a string and fails), and headers come from public/_headers (generated from the same security-headers.ts).
 */
const renderMode = process.env.FORGE_RENDER_MODE === "static" ? "static" : "server";

/** The live app or the demo (app-target.ts). The demo is always a plain export: it has no server. */
const target = appTarget(process.env);
const demo = target === "demo";
const projectDir = __dirname;
if (demo) requireDemoCopy(projectDir);
const exported = demo ? !isDev : renderMode === "static";

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_FORGE_MODE: demo ? "demo" : "server" },
  webpack(config, { dev, webpack }) {
    config.module.rules.push({
      test: /\.tsx?$/,
      include: path.join(projectDir, "src"),
      enforce: "pre",
      use: [{ loader: path.join(projectDir, "scripts/app-target-loader.cjs"), options: { demo } }],
    });
    if (!demo) {
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(
          /^@\/demo\/demo-store$/,
          path.join(projectDir, "src/shared/config/no-demo-store.ts"),
        ),
      );
    }
    if (!dev) config.plugins.push(new AppSplitGuard(target));
    return config;
  },
  ...(process.env.FORGE_NEXT_DIST_DIR ? { distDir: process.env.FORGE_NEXT_DIST_DIR } : {}),
  // Docker image (infra/docker/Dockerfile.web) only; OpenNext/Cloudflare and dev builds are unaffected.
  ...(renderMode === "server" && process.env.FORGE_NEXT_OUTPUT === "standalone"
    ? { output: "standalone" as const }
    : {}),
  ...(demo || exported
    ? {
        ...(exported ? { output: "export" as const } : {}),
        pageExtensions: ["tsx", "jsx"],
        images: { unoptimized: true },
      }
    : {
        async headers() {
          return securityHeaderRules(isDev);
        },
      }),
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // The badge sat on the phone bar's first button and the sidebar's status line. Errors still show.
  devIndicators: false,
  reactStrictMode: true,
  poweredByHeader: false,
  // The demo is built from a copy of these files (scripts/demo.mjs); `npm run typecheck` checks the originals.
  ...(demo ? { typescript: { ignoreBuildErrors: true } } : {}),
};

export default nextConfig;
