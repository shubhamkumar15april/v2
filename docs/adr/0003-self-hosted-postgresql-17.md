# ADR 0003: Self-hosted PostgreSQL 17

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Supabase provides Postgres, Auth, Cron and an edge function. The target removes Supabase.

## Decision

Run PostgreSQL 17 in Docker on the API host (a managed PG 17 can replace it later). Identity moves into .NET (Argon2id; imported bcrypt hashes are verified once, then rehashed). Data moves by two rehearsed dump/restore runs; Supabase stays read-only for 30 days.

## Consequences

Backups and off-site copies become the host's job (`Forge.Tools backup`, FRGBKP01 kept compatible).
