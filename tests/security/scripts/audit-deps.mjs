// Known-vulnerability audit for every dependency manifest in the repo: npm (production dependencies of the web app,
// all dependencies of the test frameworks) and NuGet (including transitive packages). Fails on high or critical.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const npmProjects = [
  { dir: "apps/web", args: ["--omit=dev"] },
  { dir: "tests/e2e", args: [] },
  { dir: "tests/security", args: [] },
  { dir: "tests/performance", args: [] },
];
const shell = process.platform === "win32";
let failed = false;

for (const project of npmProjects) {
  const cwd = path.join(repo, project.dir);
  if (!existsSync(path.join(cwd, "package-lock.json"))) continue;
  console.log(`\n== npm audit: ${project.dir}`);
  const run = spawnSync("npm", ["audit", "--audit-level=high", ...project.args], { cwd, stdio: "inherit", shell });
  if (run.status !== 0) failed = true;
}

console.log("\n== NuGet: apps/api (vulnerable, including transitive)");
const nuget = spawnSync("dotnet", ["list", "apps/api/Forge.slnx", "package", "--vulnerable", "--include-transitive"], {
  cwd: repo,
  encoding: "utf8",
  shell,
});
process.stdout.write(nuget.stdout ?? "");
if (nuget.status !== 0 || /\b(High|Critical)\b/.test(nuget.stdout ?? "")) failed = true;

process.exit(failed ? 1 : 0);
