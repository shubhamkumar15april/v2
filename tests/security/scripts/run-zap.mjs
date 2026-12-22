// OWASP ZAP scans in Docker (ghcr.io/zaproxy/zaproxy):
//   baseline: spider the app and report passive findings (safe against any environment you own);
//   api:      import packages/api-contract/openapi.json and actively scan every operation (local or test hosts only).
// Rule outcomes live in zap/rules.tsv (FAIL breaks the run, WARN reports, IGNORE documents an accepted finding).
// Reports: reports/zap-<mode>.{html,json,md}.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mode = process.argv[2];
if (!["baseline", "api"].includes(mode)) {
  console.error("usage: node scripts/run-zap.mjs baseline|api");
  process.exit(2);
}

const image = process.env.FORGE_ZAP_IMAGE ?? "ghcr.io/zaproxy/zaproxy:stable";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = path.join(root, "reports", "zap-work");
mkdirSync(work, { recursive: true });
copyFileSync(path.join(root, "zap", "rules.tsv"), path.join(work, "rules.tsv"));
copyFileSync(path.join(root, "..", "..", "packages", "api-contract", "openapi.json"), path.join(work, "openapi.json"));

// Docker on Linux shares the host network; Docker Desktop (Windows, macOS) reaches the host as host.docker.internal.
const hostNetwork = process.platform === "linux";
const configured = (process.env.FORGE_SECURITY_BASE_URL ?? "http://127.0.0.1:3005").replace(/\/+$/, "");
const target = hostNetwork
  ? configured
  : configured.replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/]|$)/, "//host.docker.internal");

const args = [
  "run",
  "--rm",
  ...(hostNetwork ? ["--network=host", "--user", "root"] : ["--add-host=host.docker.internal:host-gateway"]),
  "-v",
  `${work}:/zap/wrk:rw`,
  "-t",
  image,
];
if (mode === "baseline") {
  args.push(
    "zap-baseline.py",
    "-t",
    target,
    "-c",
    "rules.tsv",
    "-r",
    "zap-baseline.html",
    "-J",
    "zap-baseline.json",
    "-w",
    "zap-baseline.md",
    "-I",
  );
} else {
  args.push(
    "zap-api-scan.py",
    "-t",
    "openapi.json",
    "-f",
    "openapi",
    "-O",
    target,
    "-c",
    "rules.tsv",
    "-r",
    "zap-api.html",
    "-J",
    "zap-api.json",
    "-w",
    "zap-api.md",
    "-I",
  );
}
console.log(`ZAP ${mode} scan of ${target} (${image})`);
const result = spawnSync("docker", args, { stdio: "inherit" });
for (const ext of ["html", "json", "md"]) {
  try {
    copyFileSync(path.join(work, `zap-${mode}.${ext}`), path.join(root, "reports", `zap-${mode}.${ext}`));
  } catch {
    // The scan failed before writing this report.
  }
}
// zap-*.py exit codes: 0 clean, 1 FAIL rules hit, 2 WARN only (accepted with -I), 3 scan error.
process.exit(result.status === 2 ? 0 : (result.status ?? 3));
