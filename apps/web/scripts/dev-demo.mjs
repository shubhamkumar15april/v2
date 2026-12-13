import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const next = require.resolve("next/dist/bin/next");
const result = spawnSync(process.execPath, [next, "dev", "--webpack", "--port", "3000", ...process.argv.slice(2)], {
  env: { ...process.env, NEXT_PUBLIC_FORGE_MODE: "demo" },
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
