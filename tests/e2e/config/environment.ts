import { randomBytes } from "node:crypto";
import path from "node:path";

/** Which build of the app the run targets: the in-browser demo, or the real server stack. */
export type E2eTarget = "demo" | "server";

export interface E2eEnvironment {
  readonly target: E2eTarget;
  /** Origin the browser and API client talk to. */
  readonly baseURL: string;
  /** True on CI: no server reuse, `test.only` forbidden. */
  readonly ci: boolean;
  /** Demo target only: port for the `next start` server Playwright launches. */
  readonly demoPort: number;
  /** Absolute path of the Next.js app the demo server is started from. */
  readonly webAppDir: string;
  /** Server target only: one-time token printed by `apps/web/scripts/supabase-setup.mjs`. */
  readonly setupToken: string;
  /** Stable id for this run; `{{run.id}}` in the Excel data resolves to it. */
  readonly runId: string;
  readonly workers: number;
  readonly retries: number;
  /** Excel workbook holding the test data. */
  readonly dataFile: string;
}

const root = path.resolve(__dirname, "..");

function integer(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0)
    throw new Error(`${name} must be a non-negative integer, got "${value}".`);
  return parsed;
}

/**
 * Reads FORGE_E2E_* variables once (see tests/e2e/.env.example). The run id is written back to the process
 * environment so every Playwright worker resolves `{{run.id}}` to the same value.
 */
export function loadEnvironment(env: NodeJS.ProcessEnv = process.env): E2eEnvironment {
  const target = (env.FORGE_E2E_TARGET ?? "demo") as E2eTarget;
  if (target !== "demo" && target !== "server") {
    throw new Error(`FORGE_E2E_TARGET must be "demo" or "server", got "${target}".`);
  }

  const demoPort = integer(env.FORGE_DEMO_PORT, 3000, "FORGE_DEMO_PORT");
  const runId = env.FORGE_E2E_RUN_ID || `${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
  env.FORGE_E2E_RUN_ID = runId;

  return {
    target,
    baseURL: env.FORGE_E2E_BASE_URL || (target === "demo" ? `http://127.0.0.1:${demoPort}` : "http://127.0.0.1:3005"),
    ci: Boolean(env.CI),
    demoPort,
    webAppDir: path.resolve(root, env.FORGE_E2E_WEB_DIR ?? "../../apps/web"),
    setupToken: env.FORGE_E2E_SETUP_TOKEN || "forge-e2e-setup-token-2026",
    runId,
    workers: integer(env.FORGE_E2E_WORKERS, 1, "FORGE_E2E_WORKERS"),
    retries: integer(env.FORGE_E2E_RETRIES, 0, "FORGE_E2E_RETRIES"),
    dataFile: path.resolve(root, env.FORGE_E2E_DATA_FILE ?? "test-data/forge-e2e-data.xlsx"),
  };
}

export const environment = loadEnvironment();
