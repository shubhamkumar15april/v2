import { defineConfig } from "@playwright/test";

/** `npm run data:check`: validates the Excel workbook without starting a browser or a server. */
export default defineConfig({
  testDir: "./tests/data",
  outputDir: "reports/data-artifacts",
  reporter: [["list"]],
  workers: 1,
});
