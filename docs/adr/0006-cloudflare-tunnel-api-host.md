# ADR 0006: Cloudflare Tunnel to the API host

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

The .NET API, worker and PostgreSQL need a machine; Cloudflare's free plan cannot run them.

## Decision

Run them with Docker Compose on a gym PC or small VM and expose only the API through Cloudflare Tunnel (`infra/proxy/cloudflared`). No inbound ports are opened.

## Consequences

The host must stay online for sign-in and data. `X-Forwarded-*` headers are trusted only from Cloudflare.
