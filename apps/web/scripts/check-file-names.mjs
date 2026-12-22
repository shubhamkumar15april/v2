// File and folder naming check (part of `npm run lint`): kebab-case everywhere, plus Next.js routing folders
// such as `[id]`, `[...path]` and `(group)`.
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const roots = ["src", "tests", "scripts", "public", "worker"];
const kebabFile = /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+)*$/;
const folder = /^([a-z0-9]+(-[a-z0-9]+)*|\[(\.\.\.)?[a-zA-Z]+\]|\([a-z]+\))$/;
// Names fixed by a platform (Cloudflare reads public/_headers).
const platformNames = new Set(["public/_headers"]);
const problems = [];

const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const rel = path.relative(root, full).split(path.sep).join("/");
    if (statSync(full).isDirectory()) {
      if (!folder.test(name)) problems.push(`folder ${rel}`);
      walk(full);
    } else if (!kebabFile.test(name) && !platformNames.has(rel)) {
      problems.push(`file ${rel}`);
    }
  }
};
for (const r of roots) walk(path.join(root, r));

if (problems.length) {
  console.error(`Names must be kebab-case:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log("file and folder names ok");
