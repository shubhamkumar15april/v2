# ADR 0004: No PL/pgSQL: business logic lives in C#

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Twelve database functions (membership lifecycle, ledger reconciliation, access status, CSV import, retention) and a pg_cron job hold business logic.

## Decision

Port each function to a C# service inside the module that owns it, proven by a parity test that runs the SQL function and the C# code on the same PostgreSQL 17 fixtures. Hangfire replaces pg_cron. A final migration drops the functions and the schema is squashed into a function-free baseline.

## Consequences

Declarative rules stay in the database (CHECK/EXCLUDE constraints, unique indexes, append-only REVOKEs). Restricted roles get explicit table grants instead of SECURITY DEFINER functions. An architecture test fails if any function appears in schema `forge`.
