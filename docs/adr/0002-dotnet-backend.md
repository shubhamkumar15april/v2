# ADR 0002: C# / ASP.NET Core 10 replaces the Next.js BFF

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

The Next.js app serves 161 API operations next to the UI. The owner wants a C# backend and a frontend-only Next.js app.

## Decision

Port every operation to `apps/api` module by module (strangler fig): the .NET API sits in front and forwards unported operations to the BFF (YARP) behind per-module flags. The TypeScript code and SQL are the behavioural source of truth; the HTTP contract (`packages/api-contract/openapi.json`) is preserved exactly.

## Consequences

Each module ships with parity tests, contract diff and green browser suites before its flag turns on; turning a flag off is the rollback. The BFF (`apps/web/src/server`) is deleted only after the last module (identity) moves.
