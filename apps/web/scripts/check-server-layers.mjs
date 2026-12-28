// Keeps the server code (src/server) in layers, so a change in one place cannot pull in half of the others:
//
//   domain    pure rules and the Problem error      may use nothing but domain
//   platform  database, crypto, outside systems     + domain
//   services  steps several features share          + the request helpers in api/ (REQUEST_HELPERS)
//   features  the operations                        + services, and another feature in one direction only
//   api       routing and the checks before a handler (may use everything)
//
// Imports must also never go round in a circle. Type-only imports count: they tie two files together all the same.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The part of api/ that knows a request but no route: context, input reading, paging, answers, key scopes. */
const REQUEST_HELPERS = new Set([
  "context",
  "input",
  "pagination",
  "paths",
  "csv",
  "log",
  "closed-branch",
  "public-api",
]);
const MAY_USE = {
  domain: ["domain"],
  platform: ["platform", "domain"],
  services: ["services", "platform", "domain"],
  features: ["features", "services", "platform", "domain"],
  api: ["api", "features", "services", "platform", "domain"],
};

/** `files`: path inside src/server without extension → the paths it imports. Returns what is wrong, in plain words. */
export function layerProblems(files) {
  const problems = [];
  for (const [file, imports] of files) {
    const layer = file.split("/")[0];
    for (const target of imports) {
      const [to, name] = target.split("/");
      const helper = to === "api" && REQUEST_HELPERS.has(name) && (layer === "services" || layer === "features");
      if (!helper && !MAY_USE[layer]?.includes(to)) problems.push(`${file} must not import ${target}`);
    }
  }
  const state = new Map();
  const visit = (file, trail) => {
    if (state.get(file) === "done") return;
    if (state.get(file) === "open") {
      problems.push(`circular import: ${[...trail.slice(trail.indexOf(file)), file].join(" -> ")}`);
      return;
    }
    state.set(file, "open");
    for (const target of files.get(file) ?? []) visit(target, [...trail, file]);
    state.set(file, "done");
  };
  for (const file of files.keys()) visit(file, []);
  return problems;
}

function readServer(root) {
  const walk = (folder) =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? walk(join(folder, entry.name))
        : entry.name.endsWith(".ts")
          ? [join(folder, entry.name)]
          : [],
    );
  const name = (path) => relative(root, path).replaceAll("\\", "/").replace(/\.ts$/, "");
  return new Map(
    walk(root).map((path) => [
      name(path),
      [...readFileSync(path, "utf8").matchAll(/(?:\bfrom|\bimport)\s*\(?\s*"(\.[^"]+|@\/server\/[^"]+)"/g)]
        .map(([, spec]) =>
          name(spec.startsWith("@") ? join(root, spec.slice("@/server/".length)) : resolve(dirname(path), spec)),
        )
        .filter((target) => !target.startsWith("..")),
    ]),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = layerProblems(readServer(join(dirname(fileURLToPath(import.meta.url)), "../src/server")));
  if (problems.length > 0) {
    console.error(
      `Server layers are broken (rules: apps/web/scripts/check-server-layers.mjs):\n  ${problems.join("\n  ")}`,
    );
    process.exit(1);
  }
  console.log("Server layers OK: every import points down and none goes round in a circle.");
}
