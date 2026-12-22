// Data-flow ratchet (part of `npm run lint`): screens and components reach the API only through their module's
// api/ files (screen -> modules/<m>/api -> apiFetch -> /api/v1). Existing direct calls are counted in
// data-flow-baseline.json; the count per file may only go down. Run with --update after moving calls into api/.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = path.join(root, "scripts", "data-flow-baseline.json");
const pattern = /["'`]\/api\/v1[/"'`?$]/g;

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (/\.(ts|tsx)$/.test(name)) files.push(full);
  }
};
walk(path.join(root, "src", "modules"));

const counts = {};
for (const file of files) {
  const rel = path.relative(root, file).split(path.sep).join("/");
  if (!/\/(screens|components)\//.test(rel)) continue;
  const n = (readFileSync(file, "utf8").match(pattern) ?? []).length;
  if (n) counts[rel] = n;
}

if (process.argv.includes("--update")) {
  writeFileSync(baselinePath, JSON.stringify(counts, null, 2) + "\n");
  console.log(`data-flow baseline updated: ${Object.values(counts).reduce((a, b) => a + b, 0)} direct calls`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
const grown = Object.entries(counts).filter(([file, n]) => n > (baseline[file] ?? 0));
if (grown.length) {
  console.error(
    "Screens/components must call the API through their module's api/ files (see docs/architecture/data-flow.md):\n  " +
      grown.map(([file, n]) => `${file}: ${n} direct /api/v1 calls (baseline ${baseline[file] ?? 0})`).join("\n  "),
  );
  process.exit(1);
}
const total = Object.values(counts).reduce((a, b) => a + b, 0);
const before = Object.values(baseline).reduce((a, b) => a + b, 0);
console.log(
  `data flow ok (${total} legacy direct calls left${total < before ? `; run with --update to lower the baseline from ${before}` : ""})`,
);
