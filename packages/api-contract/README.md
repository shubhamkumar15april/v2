# API contract

`openapi.json` is the single HTTP contract for `/api/v1`.

- **Frontend:** `npm --prefix apps/web run gen:api` generates `apps/web/src/generated/api-schema.d.ts` (never edit the generated file).
- **Backend:** `apps/api/tests/Integration/Forge.IntegrationTests/Api/Contract/ContractDiffTests.cs` fails if any .NET operation differs from this file (path, method, operation id, status codes, schemas).
- **Legacy BFF:** `apps/web/tests/integration/contract/api-contract.test.ts` checks the TypeScript route table against it until the BFF is removed.

Change it in the same pull request as the code that implements the change.
