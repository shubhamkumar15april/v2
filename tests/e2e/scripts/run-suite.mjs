// Cross-platform suite launcher: sets FORGE_E2E_TARGET and forwards extra arguments to Playwright.
//   node scripts/run-suite.mjs demo [--grep @smoke] [--headed]
//   node scripts/run-suite.mjs server
//   node scripts/run-suite.mjs data-check     (loads and validates the Excel workbook only)
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [suite, ...args] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const cli = require.resolve("@playwright/test/cli");

const env = { ...process.env };
let command;
if (suite === "demo" || suite === "server") {
  env.FORGE_E2E_TARGET = suite;
  command = [cli, "test", ...args];
} else if (suite === "data-check") {
  env.FORGE_E2E_TARGET = "demo";
  env.FORGE_E2E_DATA_CHECK = "1";
  command = [cli, "test", "--config", "playwright.data.config.ts", ...args];
} else {
  console.error("Usage: node scripts/run-suite.mjs <demo|server|data-check> [playwright args]");
  process.exit(2);
}

const result = spawnSync(process.execPath, command, { cwd: root, env, stdio: "inherit" });
process.exit(result.status ?? 1);
