import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Architecture boundaries: app/ (routes) -> modules/<domain> (public index only) -> shared/. The legacy BFF in
// src/server is reachable only from app/api until it is deleted.
const restrict = (patterns) => ({ rules: { "no-restricted-imports": ["error", { patterns }] } });
const noDeepModuleImports = {
  group: ["@/modules/*/*"],
  message: "Import another module only through its index (@/modules/<name>).",
};
const noServer = {
  group: ["@/server", "@/server/*"],
  message: "UI code must not import the BFF server code; call the API through @/shared/api.",
};
// Browser code never talks to Supabase itself: tables and accounts are reached through /api/v1 only.
const noSupabase = {
  group: ["@supabase/*", "supabase"],
  message: "UI code must not use Supabase; call the API through @/shared/api.",
};

// Naming conventions: camelCase values, PascalCase types and React components, UPPER_CASE constants.
// Object properties are not checked: they mirror JSON contracts and database columns.
const namingConvention = {
  files: ["**/*.{ts,tsx}"],
  ignores: ["src/generated/**"],
  rules: {
    "@typescript-eslint/naming-convention": [
      "error",
      { selector: "default", format: ["camelCase"], leadingUnderscore: "allow" },
      { selector: "variable", format: ["camelCase", "PascalCase", "UPPER_CASE"], leadingUnderscore: "allow" },
      { selector: "function", format: ["camelCase", "PascalCase"] },
      { selector: "parameter", format: ["camelCase", "PascalCase"], leadingUnderscore: "allow" },
      { selector: "typeLike", format: ["PascalCase"] },
      { selector: "enumMember", format: ["PascalCase", "UPPER_CASE"] },
      {
        selector: ["property", "parameterProperty", "accessor", "method", "objectLiteralMethod", "typeMethod"],
        format: null,
      },
      { selector: "import", format: null },
    ],
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  namingConvention,
  {
    files: ["src/app/**/*.{ts,tsx}"],
    ignores: ["src/app/api/**"],
    ...restrict([noDeepModuleImports, noServer, noSupabase]),
  },
  {
    files: ["src/modules/**/*.{ts,tsx}"],
    ...restrict([
      noDeepModuleImports,
      noServer,
      noSupabase,
      { group: ["@/app/*"], message: "Modules must not import routes." },
    ]),
  },
  {
    files: ["src/shared/**/*.{ts,tsx}", "src/demo/**/*.{ts,tsx}", "src/generated/**/*.{ts,tsx}"],
    ...restrict([
      noServer,
      noSupabase,
      {
        group: ["@/modules", "@/modules/*", "@/app/*"],
        message: "shared/, demo/ and generated/ sit below modules and routes.",
      },
    ]),
  },
  globalIgnores([
    ".next*/**",
    ".demo/**",
    ".open-next/**",
    ".wrangler/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "public/sw.js",
  ]),
]);

export default eslintConfig;
