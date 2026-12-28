// `npm run build:static`: FORGE_RENDER_MODE=static export to out/ (ADR 0005), after refreshing public/_headers.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const run = (args) => {
  const result = spawnSync(process.execPath, args, {
    cwd: web,
    stdio: "inherit",
    env: { ...process.env, FORGE_RENDER_MODE: "static" },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
};

run(["--no-warnings", "scripts/gen-headers.mjs"]);
run(["node_modules/next/dist/bin/next", "build", "--webpack"]);
run(["scripts/check-app-split.mjs", "live"]);
