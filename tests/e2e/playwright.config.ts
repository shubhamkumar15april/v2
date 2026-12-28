import { defineConfig, devices } from "@playwright/test";
import { environment } from "./config/environment";

/**
 * Forge browser acceptance. FORGE_E2E_TARGET selects the projects:
 *   demo   – the in-browser demo build; build it first (`npm run demo:build`); Playwright serves it.
 *   server – a running server-mode stack at FORGE_E2E_BASE_URL. `server-onboarding` (setup wizard, Owner, first
 *            plan and member) runs first; every other server spec depends on it.
 * Run through `npm run test:demo` / `npm run test:server` (scripts/run-suite.mjs sets the target).
 */
const desktopChrome = devices["Desktop Chrome"];

export default defineConfig({
  testDir: "./tests",
  outputDir: "reports/artifacts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: environment.ci,
  workers: environment.workers,
  retries: environment.retries,
  reporter: [
    ["list"],
    ["html", { outputFolder: "reports/html", open: "never" }],
    ["junit", { outputFile: "reports/junit.xml" }],
  ],
  use: {
    baseURL: environment.baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects:
    environment.target === "demo"
      ? [{ name: "demo", testDir: "./tests/demo", use: { ...desktopChrome } }]
      : [
          {
            name: "server-onboarding",
            testDir: "./tests/server",
            testMatch: /onboarding\.spec\.ts$/,
            use: { ...desktopChrome },
          },
          {
            name: "server",
            testDir: "./tests/server",
            testIgnore: /onboarding\.spec\.ts$/,
            dependencies: ["server-onboarding"],
            use: { ...desktopChrome },
          },
        ],
  webServer:
    environment.target === "demo"
      ? {
          command: "node --no-warnings scripts/demo.mjs start",
          cwd: environment.webAppDir,
          url: `${environment.baseURL}/overview`,
          // Never another program that happens to listen on the port, such as the live app.
          reuseExistingServer: false,
          env: { FORGE_DEMO_PORT: String(environment.demoPort) },
          timeout: 120_000,
        }
      : undefined,
});
