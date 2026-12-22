import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const projectPath = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const adapter = "node_modules/@opennextjs/cloudflare/dist/cli/index.js";
const compiledEnv = projectPath(".open-next/cloudflare/next-env.mjs");
const emptyEnv = "export const production = {};\nexport const development = {};\nexport const test = {};\n";

function runCli(path, args) {
  const result = spawnSync(process.execPath, [projectPath(path), ...args], { stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function requireCleanEnvironment() {
  if (!existsSync(compiledEnv) || readFileSync(compiledEnv, "utf8") !== emptyEnv) {
    throw new Error("Run npm run cf:build to prepare a Worker bundle with runtime-only environment variables.");
  }
}

function build(args) {
  let status;
  try {
    status = runCli(adapter, ["build", ...args]);
  } finally {
    // OpenNext copies dotenv values into this module. Forge gets them from Worker bindings.
    if (existsSync(compiledEnv)) writeFileSync(compiledEnv, emptyEnv);
  }
  if (status === 0) requireCleanEnvironment();
  return status;
}

function deploy(dryRun) {
  requireCleanEnvironment();
  const hyperdrive = process.env.FORGE_HYPERDRIVE_ID;
  if ((!dryRun || hyperdrive) && !/^[a-f0-9]{32}$/i.test(hyperdrive ?? "")) {
    throw new Error("Set FORGE_HYPERDRIVE_ID to the cache-disabled Cloudflare Hyperdrive configuration ID.");
  }

  const config = JSON.parse(readFileSync(projectPath("wrangler.jsonc"), "utf8"));
  if (hyperdrive) config.hyperdrive = [{ binding: "HYPERDRIVE", id: hyperdrive }];
  const target = projectPath(".wrangler-deploy.json");
  if (existsSync(target)) unlinkSync(target);
  writeFileSync(target, JSON.stringify(config, null, 2), { flag: "wx" });
  try {
    return runCli("node_modules/wrangler/bin/wrangler.js", [
      "deploy",
      "--config",
      target,
      ...(dryRun ? ["--dry-run"] : []),
    ]);
  } finally {
    if (existsSync(target)) unlinkSync(target);
  }
}

try {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case "build":
      process.exitCode = build(args);
      break;
    case "preview":
      requireCleanEnvironment();
      process.exitCode = runCli(adapter, ["preview", ...args]);
      break;
    case "verify":
    case "deploy":
      process.exitCode = deploy(command === "verify");
      break;
    default:
      throw new Error("Choose build, preview, verify, or deploy.");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
