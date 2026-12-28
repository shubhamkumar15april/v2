import { test as base, expect } from "@playwright/test";
import { environment, type E2eEnvironment } from "@config/environment";
import { ForgeApiClient } from "@api/forge-api-client";
import { ExcelDataProvider } from "@data/excel-data-provider";
import { ForgeApp } from "@pages/forge-app";
import { AccessibilityAuditor } from "@utils/accessibility";
import { ApiWriteRecorder, requestsOutsideTheDemo } from "@utils/network";

export interface ForgeTestFixtures {
  /** Every page object, created on first use: `app.expenses.recordExpense(...)`. */
  app: ForgeApp;
  /** `/api/v1` client sharing the page's cookies (CSRF, Origin and idempotency handled). */
  api: ForgeApiClient;
  /** Signs the page in through the API as a Users-sheet record (default "owner"); returns that user. */
  signIn: (userKey?: string) => Promise<void>;
  /** axe-core WCAG 2.2 AA auditor for the current page. */
  a11y: AccessibilityAuditor;
  /** Records `/api/` write requests made by the page from the start of the test. */
  apiWrites: ApiWriteRecorder;
  /** Runs by itself: a demo test fails when any page asked a server for something, whatever else it checks. */
  demoStaysAlone: void;
}

export interface ForgeWorkerFixtures {
  /** Resolved FORGE_E2E_* settings for this run. */
  env: E2eEnvironment;
  /** Excel test data (placeholders resolved once per worker). */
  data: ExcelDataProvider;
}

export const test = base.extend<ForgeTestFixtures, ForgeWorkerFixtures>({
  env: [async ({}, use) => use(environment), { scope: "worker" }],

  data: [
    async ({ env }, use) => use(await ExcelDataProvider.load(env.dataFile, { runId: env.runId })),
    { scope: "worker" },
  ],

  app: async ({ page }, use) => use(new ForgeApp(page)),

  api: async ({ page, env }, use) => use(new ForgeApiClient(page.request, new URL(env.baseURL).origin)),

  signIn: async ({ api, data }, use) => {
    await use(async (userKey = "owner") => {
      await test.step(`sign in as ${userKey} (API)`, () => api.signIn(data.get("Users", userKey)), { box: true });
    });
  },

  a11y: async ({ page }, use) => use(new AccessibilityAuditor(page)),

  apiWrites: async ({ page }, use) => {
    const recorder = new ApiWriteRecorder(page);
    await use(recorder);
    recorder.stop();
  },

  demoStaysAlone: [
    async ({ page, env }, use) => {
      const outside = env.target === "demo" ? requestsOutsideTheDemo(page, env.baseURL) : [];
      await use();
      expect(outside, "requests the demo sent to a server").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
