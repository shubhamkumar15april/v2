// Runs the security suite with node:test: one file at a time (the rate-limit checks must not overlap), spec output on
// the console and JUnit XML in reports/ for CI.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
mkdirSync(path.join(root, "reports"), { recursive: true });
const files = readdirSync(path.join(root, "tests"))
  .filter((name) => name.endsWith(".test.ts"))
  .filter((name) => !process.argv[2] || name.includes(process.argv[2]))
  .sort()
  .map((name) => path.join("tests", name));
const result = spawnSync(
  process.execPath,
  [
    "--test",
    "--test-concurrency=1",
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    "--test-reporter=junit",
    "--test-reporter-destination=reports/junit.xml",
    ...files,
  ],
  { cwd: root, stdio: "inherit" },
);
process.exit(result.status ?? 1);
