# API contract

`openapi.json` is the single HTTP contract for `/api/v1`.

- **Frontend:** `npm --prefix apps/web run gen:api` generates `apps/web/src/generated/api-schema.d.ts` (never edit the generated file).
- **Backend:** `apps/api/tests/Integration/Forge.IntegrationTests/Api/Contract/ContractDiffTests.cs` fails if any .NET operation differs from this file (path, method, operation id, status codes, schemas).
- **Legacy BFF:** `apps/web/tests/integration/contract/api-contract.test.ts` checks the TypeScript route table against it until the BFF is removed.
- **Real answers:** every answer the .NET API tests and the BFF database tests receive is compared with this file: status, content type, field names, types, null and nested records (`ResponseContract.cs`, `apps/web/tests/support/response-contract.ts`). A field that is sometimes left out must not be in `required`; an operation with two answers lists both under `oneOf`; most error answers are not described here, so they are not compared.

`branch-isolation.json` lists every operation with a path parameter, with the record and body to try. `BranchIsolationTests.cs` (.NET, PostgreSQL) and `branch-isolation.test.ts` (BFF) check that another branch's record answers 404. Add a line there with every new operation that takes an id, or both suites fail.

Change it in the same pull request as the code that implements the change.
