# ADR 0007: Bunny Stream for exercise videos and on-demand classes

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Trainers need an exercise/workout video library and members need on-demand classes.

## Decision

A new `Forge.Modules.Media` stores video metadata; browsers upload directly to Bunny with a short-lived TUS signature and play through signed, expiring URLs issued only to allowed users. Webhook payloads are not trusted: the API re-reads status from Bunny.

## Consequences

Large files never pass through the API or the Worker. Bunny is usage-billed (storage and delivery). Keys are encrypted at rest.
