// Runs a k6 scenario: the local k6 binary when it is on PATH, otherwise the grafana/k6 Docker image. FORGE_PERF_*
// variables are passed through; localhost targets are rewritten for Docker. Reports land in reports/.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scenario = process.argv[2];
const scenarios = ["smoke", "load", "stress", "spike", "soak", "mixed", "volume"];
if (!scenarios.includes(scenario)) {
  console.error(`usage: node scripts/run-k6.mjs ${scenarios.join("|")} [extra k6 args]`);
  process.exit(2);
}

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
mkdirSync(path.join(root, "reports"), { recursive: true });
const image = process.env.FORGE_K6_IMAGE ?? "grafana/k6:2.4.0";
const local = spawnSync("k6", ["version"], { stdio: "ignore", shell: process.platform === "win32" }).status === 0;

// Docker on Linux shares the host network; Docker Desktop (Windows, macOS) reaches the host as host.docker.internal.
const hostNetwork = process.platform === "linux";
const env = Object.entries(process.env).filter(([name]) => name.startsWith("FORGE_PERF_"));
if (!local && !hostNetwork) {
  // Reach a loopback server through host.docker.internal, but present the original Host and Origin to it.
  const configured = new URL(process.env.FORGE_PERF_BASE_URL ?? "http://127.0.0.1:3005");
  if (["localhost", "127.0.0.1"].includes(configured.hostname)) {
    const rewritten = new URL(configured);
    rewritten.hostname = "host.docker.internal";
    const set = (name, value) => {
      const entry = env.find(([key]) => key === name);
      if (entry) entry[1] = value;
      else env.push([name, value]);
    };
    set("FORGE_PERF_BASE_URL", rewritten.href.replace(/\/+$/, ""));
    set("FORGE_PERF_ORIGIN", configured.origin);
    set("FORGE_PERF_HOST_HEADER", configured.host);
  }
}
const k6Args = [
  "run",
  ...env.flatMap(([name, value]) => ["-e", `${name}=${value}`]),
  ...process.argv.slice(3),
  `scenarios/${scenario}.ts`,
];

const [command, args] = local
  ? ["k6", k6Args]
  : [
      "docker",
      [
        "run",
        "--rm",
        "-i",
        ...(hostNetwork
          ? ["--network=host", "--user", String(process.getuid?.() ?? 0)]
          : ["--add-host=host.docker.internal:host-gateway"]),
        "-v",
        `${root}:/perf`,
        "-w",
        "/perf",
        image,
        ...k6Args,
      ],
    ];
console.log(`k6 ${scenario} via ${local ? "local k6" : image}`);
const result = spawnSync(command, args, { cwd: root, stdio: "inherit", shell: local && process.platform === "win32" });
process.exit(result.status ?? 1);
