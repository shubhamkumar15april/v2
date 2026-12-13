import { defineConfig, devices } from "@playwright/test";

const demoPort = process.env.FORGE_DEMO_PORT ?? "3000";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "m1-demo.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: {
    baseURL: `http://127.0.0.1:${demoPort}`,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `node node_modules/next/dist/bin/next start -p ${demoPort} -H 127.0.0.1`,
    url: `http://127.0.0.1:${demoPort}/overview`,
    reuseExistingServer: !process.env.CI && !process.env.FORGE_DEMO_PORT,
    env: {
      NEXT_PUBLIC_FORGE_MODE: "demo",
    },
  },
});
