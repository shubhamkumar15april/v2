## What and why

<!-- One or two sentences. Link the issue or ADR. -->

## Area

- [ ] apps/api (.NET)  - [ ] apps/web (Next.js)  - [ ] packages/api-contract  - [ ] infra  - [ ] docs

## Checklist

- [ ] Behavior is unchanged, or the change is described above
- [ ] `packages/api-contract/openapi.json` updated (and `npm --prefix apps/web run gen:api` run) if the API changed
- [ ] Tests added or updated; `npm run verify` and `dotnet test --solution apps/api/Forge.slnx` pass
- [ ] New database changes are new migration files (applied migrations are never edited)
- [ ] No secrets, `.env*` or personal data in code, logs or fixtures
- [ ] `docs/migration/MigrationTracker.md` updated if a module moved to .NET
