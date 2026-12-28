import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Parses JSON with comments and trailing commas (wrangler.jsonc; Prettier adds trailing commas). Strings are kept as is. */
function parseJsonc(text) {
  const stringEnd = (i) => {
    for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
    return i;
  };
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      const end = stringEnd(i);
      out += text.slice(i, end + 1);
      i = end;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new Error("Unterminated comment in JSONC.");
      i = end + 1;
    } else if (ch === ",") {
      let j = i + 1;
      while (/\s/.test(text[j] ?? "")) j++;
      const nextIsComment = text[j] === "/" && (text[j + 1] === "/" || text[j + 1] === "*");
      if (nextIsComment || (text[j] !== "}" && text[j] !== "]")) out += ch;
      else continue;
    } else {
      out += ch;
    }
  }
  return JSON.parse(out);
}

const projectPath = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const adapter = "node_modules/@opennextjs/cloudflare/dist/cli/index.js";
const compiledEnv = projectPath(".open-next/cloudflare/next-env.mjs");
/** Pages made at build time, and where open-next.config.ts looks for them. Visitors cannot open cdn-cgi paths. */
const builtPages = projectPath(".open-next/cache");
const servedPages = projectPath(".open-next/assets/cdn-cgi/_next_cache");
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
  if (status === 0) {
    requireCleanEnvironment();
    cpSync(builtPages, servedPages, { recursive: true });
  }
  return status;
}

/** The cloud region of the database, such as aws:ap-south-1, so the Worker runs next to it. */
function databaseRegion() {
  const region = process.env.FORGE_DATABASE_REGION?.trim();
  if (region && !/^(aws|gcp|azure):[a-z0-9-]+$/.test(region)) {
    throw new Error("Set FORGE_DATABASE_REGION to the database's cloud region, such as aws:ap-south-1.");
  }
  return region;
}

function deploy(dryRun) {
  requireCleanEnvironment();
  if (!existsSync(servedPages)) throw new Error("Run npm run cf:build: the bundle has no ready-made pages.");
  const region = databaseRegion();
  const hyperdrive = process.env.FORGE_HYPERDRIVE_ID;
  if ((!dryRun || hyperdrive) && !/^[a-f0-9]{32}$/i.test(hyperdrive ?? "")) {
    throw new Error("Set FORGE_HYPERDRIVE_ID to the cache-disabled Cloudflare Hyperdrive configuration ID.");
  }

  const config = parseJsonc(readFileSync(projectPath("wrangler.jsonc"), "utf8"));
  if (hyperdrive) config.hyperdrive = [{ binding: "HYPERDRIVE", id: hyperdrive }];
  if (region) config.placement = { region };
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
