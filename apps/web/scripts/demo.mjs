// The demo: a separate app that runs in the browser with made-up data (docs/architecture/demo-and-live.md).
//   node scripts/demo.mjs dev | build | check | start | deploy
// It is made in `.demo/`, a copy of this app without the server, its settings files and its API. So it cannot load the
// live app's settings, its build never replaces the live one in `.next/`, and there is no server code to call.
import { spawnSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appTarget } from "../app-target.ts";
import { cloudflareHeadersFile, demoHeaders } from "../security-headers.ts";

const web = fileURLToPath(new URL("..", import.meta.url));
const copy = path.join(web, ".demo");
const site = path.join(copy, "out");
const next = path.join(web, "node_modules/next/dist/bin/next");
const port = Number(process.env.FORGE_DEMO_PORT || 3100);

/** Everything the demo is made of. Settings files and `worker/` are not in the list, so they are never copied. */
const PARTS = [
  "src",
  "public",
  "app-target.ts",
  "next.config.ts",
  "package.json",
  "postcss.config.mjs",
  "scripts/app-target-loader.cjs",
  "security-headers.ts",
  "tsconfig.json",
];
const LEFT_OUT = ["src/server", "src/app/api"];

const inside = (name, folder) => name === folder || name.startsWith(`${folder}/`);
const belongs = (name) =>
  PARTS.some((part) => inside(name, part)) &&
  !LEFT_OUT.some((folder) => inside(name, folder)) &&
  !path.basename(name).startsWith(".env");

/** What differs from the live app outside the code: the name, the offline cache, the headers and where styles look. */
const CHANGES = {
  "public/sw.js": (text) => text.replaceAll("forge-static-shell-", "forge-demo-static-shell-"),
  "public/manifest.webmanifest": (text) =>
    JSON.stringify({ ...JSON.parse(text), name: "Forge Demo", short_name: "Forge Demo" }, null, 2),
  "public/_headers": () => demoHeaders(cloudflareHeadersFile()),
  // Tailwind skips folders that git ignores, and `.demo/` is one: name the source folder.
  "src/styles/globals.css": (text) =>
    text.replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "../**/*.{ts,tsx}";'),
};

/** Copies one file when it changed, so the demo's development server only rebuilds what is new. */
function copyFile(name) {
  const change = CHANGES[name];
  const from = readFileSync(path.join(web, name));
  const wanted = change ? Buffer.from(change(from.toString("utf8"))) : from;
  if (change && !["public/_headers"].includes(name) && wanted.equals(from)) {
    throw new Error(`scripts/demo.mjs no longer finds what it changes in ${name}.`);
  }
  const to = path.join(copy, name);
  if (existsSync(to) && readFileSync(to).equals(wanted)) return;
  mkdirSync(path.dirname(to), { recursive: true });
  writeFileSync(to, wanted);
}

const filesIn = (root, folder) =>
  readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"));

function makeCopy() {
  const wanted = PARTS.flatMap((part) =>
    statSync(path.join(web, part)).isDirectory() ? filesIn(web, part) : [part],
  ).filter(belongs);
  for (const folder of ["src", "public"]) {
    if (!existsSync(path.join(copy, folder))) continue;
    for (const name of filesIn(copy, folder)) if (!wanted.includes(name)) rmSync(path.join(copy, name));
  }
  for (const name of wanted) copyFile(name);
}

/** Keeps the copy in step with the files being edited. */
function followChanges() {
  const pending = new Set();
  let timer;
  const sync = () => {
    for (const name of pending) {
      try {
        if (existsSync(path.join(web, name))) {
          if (statSync(path.join(web, name)).isFile()) copyFile(name);
        } else rmSync(path.join(copy, name), { recursive: true, force: true });
      } catch (error) {
        console.error(`Not copied: ${name} (${error.message})`);
      }
    }
    pending.clear();
  };
  for (const folder of ["src", "public"]) {
    watch(path.join(web, folder), { recursive: true }, (_event, file) => {
      if (!file) return;
      const name = `${folder}/${String(file).replaceAll("\\", "/")}`;
      if (!belongs(name)) return;
      pending.add(name);
      clearTimeout(timer);
      timer = setTimeout(sync, 50);
    });
  }
}

const env = { ...process.env, FORGE_APP: "demo" };
delete env.FORGE_RENDER_MODE;
delete env.FORGE_NEXT_OUTPUT;
delete env.FORGE_NEXT_DIST_DIR;

function run(args, cwd = web) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const check = () => run(["--no-warnings", "scripts/check-app-split.mjs", "demo"]);

function build() {
  makeCopy();
  rmSync(site, { recursive: true, force: true });
  run([next, "build", "--webpack"], copy);
  check();
  console.log("The demo is ready in apps/web/.demo/out. Open it with: npm run demo:start");
}

function dev(args) {
  makeCopy();
  followChanges();
  const child = spawn(process.execPath, [next, "dev", "--webpack", "--port", String(port), ...args], {
    cwd: copy,
    env,
    stdio: "inherit",
  });
  child.on("exit", (code) => process.exit(code ?? 0));
}

const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

/** Headers of the built `_headers` file for one address, by Cloudflare's rules: every matching block, `!` removes. */
function headerRules() {
  const blocks = readFileSync(path.join(site, "_headers"), "utf8")
    .split(/\n\s*\n/)
    .map((block) => block.split("\n").filter((line) => line.trim() && !line.startsWith("#")))
    .filter((lines) => lines.length)
    .map(([address, ...lines]) => ({
      matches: new RegExp(
        `^${address
          .trim()
          .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
          .replaceAll("*", ".*")}$`,
      ),
      lines: lines.map((line) => line.trim()),
    }));
  return (address) => {
    const headers = new Map();
    for (const { matches, lines } of blocks) {
      if (!matches.test(address)) continue;
      for (const line of lines) {
        if (line.startsWith("! ")) headers.delete(line.slice(2).toLowerCase());
        else headers.set(line.slice(0, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 1).trim());
      }
    }
    return headers;
  };
}

/** Serves the built demo on this computer: files only, so every `/api/` address is "not found". */
function start() {
  if (!existsSync(path.join(site, "index.html"))) throw new Error("Build the demo first: npm run demo:build");
  const files = new Set(filesIn(site, "."));
  const headersFor = headerRules();
  createServer((request, response) => {
    let address = "/";
    try {
      address = decodeURIComponent(new URL(request.url, "http://demo").pathname);
    } catch {
      // An address that cannot be read is answered with the start page's rules and "not found".
      address = "/404";
    }
    const name = address.replace(/^\/+|\/+$/g, "") || "index";
    const file = [name, `${name}.html`].find((candidate) => files.has(candidate) && candidate !== "_headers");
    const allowed = request.method === "GET" || request.method === "HEAD";
    const status = !allowed ? 405 : file && name !== "404" ? 200 : 404;
    const headers = headersFor(address);
    // Only for https sites: over http on this computer it would be ignored or get in the way.
    headers.delete("strict-transport-security");
    const sent = status === 200 ? file : "404.html";
    headers.set("content-type", TYPES[path.extname(sent)] ?? "application/octet-stream");
    response.writeHead(status, Object.fromEntries(headers));
    response.end(status === 405 || request.method === "HEAD" ? undefined : readFileSync(path.join(site, sent)));
  }).listen(port, "127.0.0.1", () => console.log(`Forge demo: http://localhost:${port}/overview`));
}

function deploy(args) {
  if (!existsSync(site)) throw new Error("Build the demo first: npm run demo:build");
  check();
  run(["node_modules/wrangler/bin/wrangler.js", "deploy", "--config", "wrangler.demo.jsonc", ...args]);
}

try {
  const [command, ...args] = process.argv.slice(2);
  // Stops here, before anything is copied or started, when this terminal holds the live app's settings.
  appTarget(env);
  if (command === "dev") dev(args);
  else if (command === "build") build();
  else if (command === "check") check();
  else if (command === "start") start();
  else if (command === "deploy") deploy(args);
  else throw new Error("Choose dev, build, check, start or deploy.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
