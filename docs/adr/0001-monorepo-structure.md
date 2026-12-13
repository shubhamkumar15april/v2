# ADR 0001: Monorepo with apps, infra and packages

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

The repository grew as client/, server/, supabase/ and deploy/ side by side, with two backends and no clear ownership of shared contracts.

## Decision

One monorepo: `apps/web` (Next.js frontend), `apps/api` (ASP.NET Core 10 modular monolith), `infra/` (docker, proxy, supabase during coexistence), `packages/api-contract` (the single OpenAPI contract), `docs/`. Inside `apps/api`: `src/Host`, `src/BuildingBlocks`, `src/Modules/<Name>`. Inside `apps/web`: `app/` (routes only), `modules/<domain>` (public `index.ts`), `shared/`, `generated/`.

## Consequences

Boundaries are enforced: .NET architecture tests (modules never reference hosts or each other) and ESLint `no-restricted-imports` (routes and modules use other modules only through their index; UI never imports the BFF). Paths in CI, Docker and docs changed once.
