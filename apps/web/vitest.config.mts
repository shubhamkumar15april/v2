import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

// `npm run test:unit` (isolated modules), `npm run test:integration` (layers wired together) and
// `npm run test:database` (the BFF on a real PostgreSQL; skipped without FORGE_TEST_DATABASE_URL).
// All run in Node; files that render React opt into jsdom with `// @vitest-environment jsdom`.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  test: {
    environment: "node",
    setupFiles: ["./tests/support/setup.ts"],
    projects: [
      { extends: true, test: { name: "unit", include: ["tests/unit/**/*.test.{ts,tsx}"] } },
      { extends: true, test: { name: "integration", include: ["tests/integration/**/*.test.{ts,tsx}"] } },
      // One file at a time: roles belong to the whole server, so two files setting up on a new server collide.
      {
        extends: true,
        test: { name: "database", include: ["tests/database/**/*.test.ts"], fileParallelism: false },
      },
    ],
  },
});
