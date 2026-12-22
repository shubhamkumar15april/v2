// Writes public/_headers (Cloudflare static assets) from security-headers.ts, the single source shared with
// next.config.ts. `--check` fails when the file is stale (run by `npm run lint`).
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cloudflareHeadersFile } from "../security-headers.ts";

const target = fileURLToPath(new URL("../public/_headers", import.meta.url));
const expected = cloudflareHeadersFile();
const current = (() => {
  try {
    return readFileSync(target, "utf8");
  } catch {
    return "";
  }
})();

if (process.argv.includes("--check")) {
  if (current.replace(/\r\n/g, "\n") !== expected) {
    console.error("public/_headers is stale: run `node scripts/gen-headers.mjs`.");
    process.exit(1);
  }
  console.log("headers ok");
} else if (current !== expected) {
  writeFileSync(target, expected);
  console.log("public/_headers updated");
}
