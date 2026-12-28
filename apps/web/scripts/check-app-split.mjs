// Proves that a finished build holds only its own app (docs/architecture/demo-and-live.md). Runs after every build.
//   node scripts/check-app-split.mjs live   `.next/` and, for a static build, `out/`
//   node scripts/check-app-split.mjs demo   `.demo/out/`
// next.config.ts already stops a build that contains a file of the other app; this reads the result itself.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const target = process.argv[2];

const filesIn = (folder) =>
  existsSync(path.join(web, folder))
    ? readdirSync(path.join(web, folder), {
        recursive: true,
        withFileTypes: true,
      })
        .filter((entry) => entry.isFile() && /\.(js|mjs|css|html|json|txt|rsc|body|meta|webmanifest)$/.test(entry.name))
        .map((entry) => path.relative(web, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    : [];

/** Example values that forms of the live app show in empty fields. */
const PLACEHOLDERS = new Set(["member@example.com", "+919000000011"]);

/** Names, emails and phones written in the sample data: none of them may appear in the live app. */
function sampleValues() {
  const values = new Set();
  for (const name of readdirSync(path.join(web, "src/demo")).filter((file) => file.endsWith(".ts"))) {
    const text = readFileSync(path.join(web, "src/demo", name), "utf8");
    for (const [value] of text.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+|\+91\d{10}/g))
      if (!PLACEHOLDERS.has(value)) values.add(value);
    for (const [, value] of text.matchAll(/\b(?:name|displayName|title|firstName|lastName): "([^"]{8,})"/g)) {
      if (value.includes(" ")) values.add(value);
    }
  }
  return [...values];
}

/** Places in `text` that match, each with a little of what surrounds it. */
function found(text, pattern) {
  return [...text.matchAll(pattern)].slice(0, 3).map(({ index }) => text.slice(Math.max(0, index - 40), index + 50));
}

const problems = [];
const report = (file, places) => places.forEach((place) => problems.push(`${file}: …${place.replace(/\s+/g, " ")}…`));
const escaped = (values) => values.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");

if (target === "live") {
  const files = [...filesIn(".next/static"), ...filesIn(".next/server"), ...filesIn("out")];
  if (files.length < 50) problems.push("No finished live build was found in .next/.");
  const values = sampleValues();
  if (values.length < 20) problems.push("The sample data in src/demo was not recognised: update sampleValues().");
  // The word itself is the test: the live app has no reason to say "demo" anywhere.
  // "canNewFetchStrategyProvideMoreContent" is Next.js; `resetDemo` is a name in the live app's empty store.
  const pattern = new RegExp(`(?<!Provi|reset)(?:demo|Demo|DEMO)(?!graphic|nstrat|cra)|${escaped(values)}`, "g");
  // This file only names every import() in the source, also the ones left out of the build (`"files":[]`).
  for (const file of files.filter((name) => !name.endsWith("react-loadable-manifest.js")))
    report(file, found(readFileSync(path.join(web, file), "utf8"), pattern));
} else if (target === "demo") {
  const files = [...filesIn(".demo/out"), ...filesIn(".demo/.next/server")];
  const pages = files.filter((file) => file.startsWith(".demo/out/") && file.endsWith(".html"));
  if (pages.length < 40) problems.push("No finished demo was found in .demo/out/.");
  if (existsSync(path.join(web, ".demo/out/api"))) problems.push(".demo/out/api: the demo must not have an API.");
  const pattern =
    /FORGE_(\w*DATABASE_URL|APP_SECRET|IMPORT_SECRET|MFA_KEY)|SUPABASE_|supabase\.co|forge_(runtime|importer|jobs)\b|pg_advisory|bunnycdn/g;
  let text = "";
  for (const file of files) {
    const content = readFileSync(path.join(web, file), "utf8");
    if (file.endsWith(".js")) text += content;
    report(file, found(content, pattern));
  }
  if (!sampleValues().some((value) => text.includes(value))) problems.push("The demo has no sample data.");
  const worker = readFileSync(path.join(web, ".demo/out/sw.js"), "utf8");
  if (/"forge-static-shell-/.test(worker)) problems.push(".demo/out/sw.js uses the live app's offline cache.");
} else {
  problems.push("Choose live or demo.");
}

if (problems.length) {
  console.error(`The ${target} build is not separate from the other app:\n  ${problems.slice(0, 40).join("\n  ")}`);
  if (problems.length > 40) console.error(`  and ${problems.length - 40} more`);
  process.exit(1);
}
console.log(`app split ok: ${target}`);
