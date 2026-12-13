import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Architecture boundaries: app/ (routes) -> modules/<domain> (public index only) -> shared/. The legacy BFF in
// src/server is reachable only from app/api until it is deleted.
const restrict = (patterns) => ({ rules: { "no-restricted-imports": ["error", { patterns }] } });
const noDeepModuleImports = { group: ["@/modules/*/*"], message: "Import another module only through its index (@/modules/<name>)." };
const noServer = { group: ["@/server", "@/server/*"], message: "UI code must not import the BFF server code; call the API through @/shared/api." };

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: ["src/app/**/*.{ts,tsx}"], ignores: ["src/app/api/**"], ...restrict([noDeepModuleImports, noServer]) },
  { files: ["src/modules/**/*.{ts,tsx}"], ...restrict([noDeepModuleImports, noServer, { group: ["@/app/*"], message: "Modules must not import routes." }]) },
  {
    files: ["src/shared/**/*.{ts,tsx}", "src/demo/**/*.{ts,tsx}", "src/generated/**/*.{ts,tsx}"],
    ...restrict([noServer, { group: ["@/modules", "@/modules/*", "@/app/*"], message: "shared/, demo/ and generated/ sit below modules and routes." }]),
  },
  globalIgnores([".next*/**", ".open-next/**", ".wrangler/**", "out/**", "build/**", "next-env.d.ts", "public/sw.js", "playwright-report/**", "test-results/**"]),
]);

export default eslintConfig;
