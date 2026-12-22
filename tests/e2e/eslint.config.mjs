import playwright from "eslint-plugin-playwright";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/**", "reports/**"] },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      "@typescript-eslint/naming-convention": [
        "error",
        { selector: "default", format: ["camelCase"], leadingUnderscore: "allow" },
        { selector: "variable", format: ["camelCase", "PascalCase", "UPPER_CASE"] },
        { selector: "typeLike", format: ["PascalCase"] },
        { selector: ["property", "objectLiteralProperty", "typeProperty", "method", "import"], format: null },
      ],
    },
  },
  {
    // Page objects hold locators and actions; assertions about the scenario belong in specs.
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["../../tests/*", "@fixtures"], message: "Framework code must not import specs or fixtures." },
          ],
        },
      ],
    },
  },
  {
    files: ["tests/**/*.spec.ts"],
    ...playwright.configs["flat/recommended"],
    rules: {
      ...playwright.configs["flat/recommended"].rules,
      // Assertions live in page-object `expect…` methods, which the plugin cannot see.
      "playwright/expect-expect": ["error", { assertFunctionPatterns: ["^expect[A-Z]", "^checkIn", "^signIn"] }],
      "playwright/no-conditional-in-test": "off",
      "playwright/no-conditional-expect": "off",
      "no-restricted-imports": [
        "error",
        { paths: [{ name: "@playwright/test", message: "Import test and expect from @fixtures." }] },
      ],
    },
  },
);
