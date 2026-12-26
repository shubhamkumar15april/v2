# Forge browser acceptance tests

A separate Playwright package that tests Forge the way users use it. It covers two targets:
- **demo**: the in-browser demo build.
- **server**: a real server-mode stack.

Everything test-related lives here: configuration, page objects, fixtures, test data, specs and reports.

```
tests/e2e/
├── playwright.config.ts        projects per target, reporters, artifacts, demo web server
├── playwright.data.config.ts   workbook validation only (no browser)
├── config/environment.ts       typed FORGE_E2E_* settings
├── src/
│   ├── pages/                  page objects (one per screen) + ForgeApp facade (`app.expenses…`)
│   ├── components/             shared UI pieces: app shell, desk and view customizers
│   ├── fixtures/index.ts       custom `test` / `expect`: app, api, data, env, signIn, a11y, apiWrites
│   ├── data/                   Excel provider, sheet schemas and record types, {{placeholders}}
│   ├── api/                    CSRF-aware /api/v1 client (setup and security checks)
│   └── utils/                  layout, keyboard, network, browser storage, axe auditor
├── test-data/forge-e2e-data.xlsx
├── tests/
│   ├── demo/                   demo-build specs
│   ├── server/                 server specs; 00-onboarding runs first, as its own project
│   └── data/                   workbook validation
├── scripts/                    run-suite.mjs (launcher), create-test-data.mjs (seed workbook)
└── reports/                    html, junit.xml, traces/screenshots/videos of failures (git-ignored)
```

## Setup

```sh
npm ci --prefix tests/e2e
cd tests/e2e && npx playwright install chromium
```

## Running

| Command (repo root) | What it runs |
| --- | --- |
| `npm run test:e2e` | Demo suite. Build the app first with `NEXT_PUBLIC_FORGE_MODE=demo npm run build`; Playwright starts `next start` itself. It reuses whatever already listens on the port, so set `FORGE_DEMO_PORT` if port 3000 is busy. |
| `npm run test:e2e:server` | Server suite against `FORGE_E2E_BASE_URL` (default `http://127.0.0.1:3005`). It needs local Supabase (`npx supabase --workdir infra start`) and a server-mode build. The stack must be fresh, because onboarding runs the setup wizard. You also need `FORGE_E2E_SETUP_TOKEN`. CI shows the full recipe (`.github/workflows/ci-web.yml`, job `browser-acceptance`). |
| `npm run e2e:verify` | Lint, Prettier, typecheck, then workbook validation. |

From `tests/e2e`, pass extra Playwright arguments through the launcher:
- `node scripts/run-suite.mjs demo --grep @smoke`
- `node scripts/run-suite.mjs server --headed`
- `npm run report` opens the last HTML report.

**Tags:**
- Target: `@demo`, `@server`.
- Area: `@navigation`, `@workflows`, `@appearance`, `@customization`, `@regression`, `@pwa`, `@security`, `@a11y`.
- Speed: `@smoke` marks the fast subset.

**Settings** are listed in `.env.example`. They are read from the environment; no file is loaded:
- `FORGE_E2E_TARGET`
- `FORGE_E2E_BASE_URL`
- `FORGE_E2E_SETUP_TOKEN`
- `FORGE_DEMO_PORT`
- `FORGE_E2E_WORKERS`
- `FORGE_E2E_RETRIES`
- `FORGE_E2E_DATA_FILE`
- `FORGE_E2E_RUN_ID`

## Writing tests

```ts
import { expect, test } from "@fixtures";

test("an expense can be voided", { tag: ["@server", "@regression"] }, async ({ app, data, signIn }) => {
  const expense = data.get("Expenses", "rent");
  await signIn(); // API sign-in, shares cookies with the page
  await app.expenses.open();
  await app.expenses.recordExpense(expense);
  await app.expenses.voidLatest(expense.voidReason);
});
```

**Rules** (ESLint enforces most of them):
- **Imports.** Specs import `test` and `expect` from `@fixtures`, never from `@playwright/test`.
- **No raw selectors in specs.** Locators and user actions belong in a page object under `src/pages`, or in a component under `src/components` when several screens share it.
  - Name assertion helpers `expect…`.
  - Page-object methods run as named steps (`this.step(...)`), so reports read like user journeys.
- **Values come from the workbook.** Don't hard-code test values in specs; add a row to the workbook instead.
- **Sign in through the fixture.** Use the `signIn` fixture unless the login screen is what the test covers.
- **Order.** Server specs share one database.
  - `00-onboarding` creates the Owner, plan and member that the others use.
  - Later files run in name order, one worker.

## Test data (Excel)

`test-data/forge-e2e-data.xlsx` has one worksheet per record type. Row 1 holds the column names; every row has a unique `key`. Tests read rows with `data.get(sheet, key)`. They read route lists with `data.routes(group)` and demo constants with `data.demo(key)`.

**Cells may contain placeholders**, resolved when the workbook loads (once per worker):

| Placeholder | Value |
| --- | --- |
| `{{run.id}}` | One id per test run, shared by all workers |
| `{{unique}}` | 6 random letters or digits, new on every use |
| `{{digits:N}}` | N random digits |
| `{{date:+N}}` / `{{date:-N}}` / `{{date}}` | Today ± N days, as `YYYY-MM-DD` |
| `{{env:NAME}}` | An environment variable |

**Loading is strict.** A workbook is rejected, with the sheet, row and column, when it has:
- a missing sheet or column;
- an empty cell;
- a non-numeric value in a number column;
- a duplicate key;
- an unknown placeholder.

Rows with an empty `key` are ignored, so you can use them for notes.

**Changing the data:**
- **Edit the workbook** in Excel or LibreOffice, then run `npm run data:check`.
- **Add a sheet:**
  1. Add the record type and its column schema in `src/data/models.ts`.
  2. Add the seed rows in `scripts/create-test-data.mjs`.
  3. Rebuild with `npm run data:create`. This overwrites manual edits to the workbook.
- **Read me sheet.** The workbook's first sheet repeats these rules for people who only open the Excel file.
