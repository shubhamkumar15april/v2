# API: inventory, consolidation and migration

Every `/api/v1` operation, the consolidation decisions, how operations move to .NET, the per-module porting guide and the frontend contract.

Sections: API inventory (`/api/v1`) · API consolidation plan · API migration plan · Module migration catalog · Frontend integration plan.

## API inventory (`/api/v1`)

> **Status (2026-12-13):** Accurate: 163 operations (161 + 2 workspace reads). `POST /users/{id}/mfa-reset` now has a UI caller, so 11 UI gaps + 1 external webhook remain.

> **Superseded (2026-12-23):** the current list of all 166 operations, with roles, callers and decisions, is [api-review.md](../architecture/api-review.md). The tables below are the 2026-12-12 snapshot and still name the operations removed or merged since, including eight of the UI gaps' operations.

Generated from the route registry (`apps/web/src/server/features/**`, `apps/web/src/server/api/registry.ts`) and every `/api/v1` call site in `apps/web/src/app`, `components` and `lib`.
Rows marked "no UI caller" were verified by hand (any HTTP method, any path construction). No UI caller was not a reason to delete an operation at the time; the owner decided on 2026-12-23 to remove the ones still without a screen.

_Snapshot: 2026-12-12, commit e687849._

### Summary

| Metric | Value |
| --- | --- |
| Operations | **163** (62 GET, 101 writes): 161 feature operations across 17 modules + 2 aggregated screen reads (`/overview/workspace`, `/members/{id}/workspace`, added 2026-12-13) |
| Frontend call sites | 312 (excluding the generated `schema.d.ts`) |
| Operations with no UI caller | **13**: 12 UI gaps + 1 external webhook |
| Duplicate operations (same method + path) | 0 |
| Served by .NET today | 1 (`GET /health`) |

Access levels: `management` 43 · `desk` 42 · `owners` 31 · `session` 23 · `public` 7 · `staff` 5 · `portalRoles` 4 · `[owner]` 3 · `maintenanceAccess` 3.

### Operations without a UI caller

| Operation | Classification | Notes |
| --- | --- | --- |
| `PATCH /users/{id}` | UI gap | Edit user profile/role: no edit form in /accounts (only create, disable/enable, reset, sessions). |
| `POST /invoices` | UI gap | Manual invoice creation: billing UI only lists invoices; enrollment/renewal create invoices server-side. |
| `POST /payments/{id}/allocate` | UI gap | Allocate unapplied credit (guardrail G-03): no button on payment detail. |
| `PATCH /trainers/{id}` | UI gap | Edit trainer: trainer detail is read-only. |
| `POST /trainers/{id}/availability` | UI gap | Add availability slot: detail page only lists slots. |
| `DELETE /trainers/{id}/availability/{availabilityId}` | UI gap | Remove availability slot. |
| `PATCH /plans/{id}` | UI gap | Rename/describe plan: plans UI supports create, version, archive only. |
| `POST /users/{id}/mfa-reset` | UI gap (security) | Owner-to-Owner MFA recovery documented in RUNBOOK.md has no UI; today it needs a raw API call. |
| `POST /integrations/reminders` | UI gap | Queue a reminder manually: settings panel lists and dispatches only. |
| `POST /webhooks/payments/{branchId}` | External | Called by Razorpay (the only payment provider), never by the UI. Keep. |
| `PATCH /leads/{id}` | UI gap | Edit lead details: lead detail supports stage, activities and conversion only. |
| `POST /memberships/{id}/freezes/{freezeId}/cancel` | UI gap | Cancel a scheduled freeze. |
| `PATCH /announcements/{id}` | UI gap | Edit/unpublish announcement. |

### Heaviest screens (call sites per file)

| File | `/api/v1` call sites |
| --- | --- |
| `app/(operations)/members/[id]/page.tsx` | 27 |
| `components/members/member-workspace-panels.tsx` | 23 |
| `components/settings/biometric-settings-panel.tsx` | 18 |
| `app/(admin)/accounts/page.tsx` | 10 |
| `app/(training)/assets/page.tsx` | 10 |
| `app/(operations)/attendance/page.tsx` | 9 |
| `app/(operations)/overview/page.tsx` | 9 |
| `app/(revenue)/billing/page.tsx` | 9 |
| `app/(training)/assessments/page.tsx` | 9 |
| `app/(operations)/classes/[id]/page.tsx` | 8 |

### All operations by module

#### admin (20)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/audit` | owners | `app/(admin)/audit/page.tsx`, `app/(operations)/overview/page.tsx`, `lib/api/schema.d.ts` |
| GET | `/branches` | session | `lib/api/schema.d.ts` |
| POST | `/branches` | owners | `lib/auth/session-context.tsx` |
| PATCH | `/branches/{id}` | owners | `modules/organization/api/branches.ts` |
| GET | `/branches/{id}/history` | owners | `modules/organization/api/branches.ts` |
| GET | `/branches/overview` | owners | `modules/organization/api/branches.ts` |
| DELETE | `/me/preferences` | session | `lib/customization/preferences.tsx` |
| GET | `/me/preferences` | session | `lib/api/schema.d.ts`, `lib/customization/preferences.tsx` |
| PUT | `/me/preferences` | session | `lib/customization/preferences.tsx` |
| GET | `/overview` | desk | `app/(operations)/attendance/page.tsx`, `app/(operations)/classes/page.tsx`, `app/(operations)/enroll/page.tsx`, `app/(operations)/members/page.tsx`, `app/(operations)/overview/page.tsx`, `app/(revenue)/billing/page.tsx`, `app/(revenue)/plans/page.tsx`, `components/layout/app-shell.tsx`, `components/members/member-workspace-panels.tsx`, `lib/api/schema.d.ts` |
| GET | `/preferences` | session | `lib/api/schema.d.ts` |
| PUT | `/preferences` | owners | `lib/customization/preferences.tsx` |
| GET | `/settings` | management | `components/settings/settings-hub.tsx`, `lib/api/schema.d.ts` |
| PATCH | `/settings` | owners | `components/settings/settings-hub.tsx` |
| GET | `/users` | management | `app/(admin)/accounts/page.tsx`, `app/(training)/assets/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/users` | management | `app/(admin)/accounts/page.tsx`, `app/(training)/assets/page.tsx` |
| PATCH | `/users/{id}` | management | — (UI gap) |
| PUT | `/users/{id}/branches` | owners | `app/(admin)/accounts/page.tsx` |
| PUT | `/users/{id}/status` (`active`, `disabled`) | management | `app/(admin)/accounts/page.tsx` |
| POST | `/users/{id}/reset-password` | management | `app/(admin)/accounts/page.tsx` |
| GET | `/users/{id}/sessions` | owners | `lib/api/schema.d.ts` |
| POST | `/users/{id}/sessions/{sessionId}/revoke` | owners | `app/(admin)/accounts/page.tsx` |

#### billing (9)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/invoices` | desk | `app/(operations)/overview/page.tsx`, `app/(revenue)/billing/page.tsx`, `components/members/member-workspace-panels.tsx`, `lib/api/schema.d.ts` |
| POST | `/invoices` | desk | — (UI gap) |
| GET | `/invoices/{id}` | session | `app/(operations)/members/[id]/page.tsx`, `app/(revenue)/billing/invoices/[id]/page.tsx`, `components/members/member-workspace-panels.tsx`, `lib/api/schema.d.ts` |
| POST | `/invoices/{id}/void` | management | `app/(revenue)/billing/invoices/[id]/page.tsx` |
| GET | `/payments` | desk | `app/(revenue)/billing/page.tsx`, `components/members/member-workspace-panels.tsx`, `lib/api/schema.d.ts` |
| POST | `/payments` | desk | `app/(operations)/members/[id]/page.tsx`, `app/(revenue)/billing/invoices/[id]/page.tsx`, `app/(revenue)/billing/page.tsx`, `components/members/member-workspace-panels.tsx` |
| GET | `/payments/{id}` | desk | `app/(revenue)/billing/payments/[id]/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/payments/{id}/allocate` | desk | — (UI gap) |
| POST | `/payments/{id}/refunds` | owners | `app/(revenue)/billing/payments/[id]/page.tsx` |

#### biometrics (17)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/integrations/biometrics` | management | `app/(operations)/attendance/page.tsx`, `app/(operations)/members/[id]/page.tsx`, `components/settings/biometric-settings-panel.tsx` |
| PUT | `/integrations/biometrics` | owners | `components/settings/biometric-settings-panel.tsx` |
| GET | `/integrations/biometrics/commands` | management | `components/settings/biometric-settings-panel.tsx` |
| POST | `/integrations/biometrics/device-users` | management | `components/settings/biometric-settings-panel.tsx` |
| POST | `/integrations/biometrics/devices/{serial}/commands` (`sync-time`, `pull-logs`) | management | `components/settings/biometric-settings-panel.tsx` |
| PUT | `/integrations/biometrics/devices/{serial}/status` (`revoked`, `active`) | owners | `components/settings/biometric-settings-panel.tsx` |
| POST | `/integrations/biometrics/devices/sync` | management | `components/settings/biometric-settings-panel.tsx` |
| GET | `/integrations/biometrics/mappings` | management | `app/(operations)/members/[id]/page.tsx`, `components/members/member-workspace-panels.tsx`, `components/settings/biometric-settings-panel.tsx` |
| POST | `/integrations/biometrics/mappings` | management | `app/(operations)/members/[id]/page.tsx`, `components/settings/biometric-settings-panel.tsx` |
| DELETE | `/integrations/biometrics/mappings/{id}` | management | `app/(operations)/members/[id]/page.tsx` |
| POST | `/integrations/biometrics/mappings/{id}/resync` | management | `app/(operations)/members/[id]/page.tsx`, `components/members/member-workspace-panels.tsx`, `components/settings/biometric-settings-panel.tsx` |
| GET | `/integrations/biometrics/punches` | desk | `components/settings/biometric-settings-panel.tsx` |
| POST | `/integrations/biometrics/punches/{id}/resolve` | desk | `components/settings/biometric-settings-panel.tsx` |
| POST | `/integrations/biometrics/punches/ingest` | management | `components/settings/biometric-settings-panel.tsx` |
| POST | `/integrations/biometrics/reconcile-all` | management | `components/settings/biometric-settings-panel.tsx` |

#### catalog (13)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/plans` | desk | `app/(operations)/enroll/page.tsx`, `app/(operations)/members/[id]/page.tsx`, `app/(operations)/overview/page.tsx`, `app/(revenue)/plans/page.tsx`, `components/members/member-workspace-panels.tsx`, `lib/api/schema.d.ts` |
| POST | `/plans` | owners | `app/(revenue)/plans/page.tsx` |
| GET | `/plans/{id}` | desk | `lib/api/schema.d.ts` |
| PATCH | `/plans/{id}` | owners | — (UI gap) |
| POST | `/plans/{id}/archive` | owners | `app/(revenue)/plans/page.tsx` |
| POST | `/plans/{id}/versions` | owners | `app/(revenue)/plans/page.tsx` |
| GET | `/trainers` | desk | `app/(operations)/classes/new/page.tsx`, `app/(operations)/classes/page.tsx`, `app/(operations)/enroll/page.tsx`, `app/(operations)/members/page.tsx`, `app/(operations)/members/[id]/page.tsx`, `app/(training)/trainers/page.tsx`, `components/members/member-workspace-panels.tsx`, `lib/api/schema.d.ts` |
| POST | `/trainers` | management | `app/(training)/trainers/page.tsx` |
| GET | `/trainers/{id}` | staff | `app/(training)/trainers/[id]/page.tsx`, `lib/api/schema.d.ts` |
| PATCH | `/trainers/{id}` | management | — (UI gap) |
| GET | `/trainers/{id}/availability` | staff | `app/(training)/trainers/[id]/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/trainers/{id}/availability` | management | — (UI gap) |
| DELETE | `/trainers/{id}/availability/{availabilityId}` | management | — (UI gap) |

#### classes (11)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/attendance` | desk | `app/(operations)/attendance/page.tsx`, `components/members/member-workspace-panels.tsx`, `lib/api/schema.d.ts` |
| POST | `/bookings` | desk | `app/(operations)/classes/[id]/page.tsx` |
| POST | `/bookings/{id}/cancel` | desk | `app/(operations)/classes/[id]/page.tsx` |
| POST | `/check-ins` | desk | `app/(operations)/attendance/page.tsx`, `app/(operations)/overview/page.tsx`, `components/members/member-workspace-panels.tsx` |
| GET | `/classes` | session | `app/(operations)/classes/page.tsx`, `app/(operations)/overview/page.tsx`, `app/(training)/trainers/[id]/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/classes` | desk | `app/(operations)/classes/new/page.tsx` |
| GET | `/classes/{id}` | session | `app/(operations)/classes/[id]/page.tsx`, `lib/api/schema.d.ts` |
| PATCH | `/classes/{id}` | desk | `app/(operations)/classes/[id]/page.tsx` |
| GET | `/classes/{id}/bookings` | session | `app/(operations)/classes/[id]/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/classes/{id}/cancel` | desk | `app/(operations)/classes/[id]/page.tsx` |

#### identity/mfa (5)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| POST | `/auth/mfa/challenge` | public | `app/(auth)/login/page.tsx` |
| POST | `/auth/mfa/setup` | [owner] | `components/settings/account-security-panels.tsx` |
| GET | `/auth/mfa/status` | session | `components/settings/account-security-panels.tsx`, `lib/api/schema.d.ts` |
| POST | `/auth/mfa/verify` | [owner] | `components/settings/account-security-panels.tsx` |
| POST | `/users/{id}/mfa-reset` | [owner] | — (UI gap (security)) |

#### identity/routes (7)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| POST | `/auth/change-password` | session | `components/settings/account-security-panels.tsx` |
| POST | `/auth/login` | public | `app/(auth)/login/page.tsx` |
| POST | `/auth/logout` | session | `lib/auth/session-context.tsx` |
| POST | `/auth/switch-branch` | session | `lib/auth/session-context.tsx` |
| GET | `/session` | public | `lib/api/schema.d.ts`, `lib/auth/session-context.tsx` |
| POST | `/setup` | public | `app/(auth)/setup/page.tsx` |
| GET | `/setup/status` | public | `app/(auth)/login/page.tsx`, `app/(auth)/setup/page.tsx`, `lib/api/schema.d.ts` |

#### imports (2)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| POST | `/imports/{id}/apply` | owners | `app/(operations)/members/import/page.tsx` |
| POST | `/imports/members/preview` | management | `app/(operations)/members/import/page.tsx` |

#### integrations (10)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/integrations/accounting/export` | owners | `components/settings/m5-providers-panel.tsx` |
| GET | `/integrations/payments/webhooks` | management | `components/settings/m5-providers-panel.tsx` |
| GET | `/integrations/providers` | management | `components/settings/m5-providers-panel.tsx` |
| PUT | `/integrations/providers/{category}` | owners | `components/settings/m5-providers-panel.tsx` |
| GET | `/integrations/reminders` | desk | `components/settings/m5-providers-panel.tsx` |
| POST | `/integrations/reminders` | desk | — (UI gap) |
| POST | `/integrations/reminders/dispatch` | management | `components/settings/m5-providers-panel.tsx` |
| GET | `/members/{id}/messaging-consent` | staff | `app/(operations)/members/[id]/page.tsx` |
| PUT | `/members/{id}/messaging-consent` | desk | `app/(operations)/members/[id]/page.tsx` |
| POST | `/webhooks/payments/{branchId}` | public | — (External) |

#### leads (10)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/leads` | desk | `app/(revenue)/leads/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/leads` | desk | `app/(revenue)/leads/page.tsx` |
| GET | `/leads/{id}` | desk | `app/(revenue)/leads/[id]/page.tsx`, `lib/api/schema.d.ts` |
| PATCH | `/leads/{id}` | desk | — (UI gap) |
| POST | `/leads/{id}/activities` | desk | `app/(revenue)/leads/[id]/page.tsx` |
| POST | `/leads/{id}/convert` | desk | `app/(revenue)/leads/[id]/page.tsx` |
| POST | `/leads/{id}/stage` | desk | `app/(revenue)/leads/[id]/page.tsx` |
| POST | `/memberships/{id}/follow-ups` | desk | `app/(revenue)/renewals/page.tsx`, `components/members/member-workspace-panels.tsx` |
| POST | `/memberships/{id}/follow-ups/{followUpId}/close` | desk | `app/(revenue)/renewals/page.tsx` |
| GET | `/renewals` | desk | `app/(revenue)/renewals/page.tsx`, `components/members/member-workspace-panels.tsx`, `lib/api/schema.d.ts` |

#### members (11)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/members` | staff | `app/(operations)/attendance/page.tsx`, `app/(operations)/members/page.tsx`, `app/(operations)/overview/page.tsx`, `app/(training)/trainers/[id]/page.tsx`, `components/members/member-add-workspace.tsx`, `components/members/member-combobox.tsx`, `lib/api/schema.d.ts` |
| POST | `/members` | desk | `components/members/member-add-workspace.tsx` |
| DELETE | `/members/{id}` | owners | `app/(operations)/members/[id]/page.tsx` |
| GET | `/members/{id}` | staff | `app/(operations)/members/page.tsx`, `app/(operations)/members/[id]/page.tsx`, `components/members/member-combobox.tsx`, `components/members/member-workspace-panels.tsx`, `lib/api/schema.d.ts` |
| PATCH | `/members/{id}` | desk | `app/(operations)/members/[id]/page.tsx` |
| POST | `/members/{id}/anonymize` | owners | `app/(operations)/members/[id]/page.tsx` |
| GET | `/members/{id}/delete-check` | owners | `app/(operations)/members/[id]/page.tsx` |
| GET | `/members/{id}/export` | owners | `app/(operations)/members/[id]/page.tsx`, `lib/api/schema.d.ts` |
| GET | `/members/{id}/history` | desk | `app/(operations)/members/[id]/history/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/members/{id}/trainer` | desk | `app/(operations)/members/[id]/page.tsx` |
| GET | `/members/deletion-requests` | owners | `app/(operations)/members/page.tsx`, `app/(operations)/members/[id]/page.tsx`, `components/members/member-combobox.tsx`, `components/members/member-workspace-panels.tsx`, `lib/api/schema.d.ts` |

#### memberships (6)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| POST | `/enrollments` | desk | `app/(operations)/enroll/page.tsx`, `components/members/member-workspace-panels.tsx` |
| POST | `/memberships/{id}/cancel` | management | `app/(operations)/members/[id]/page.tsx` |
| POST | `/memberships/{id}/freeze` | desk | `app/(operations)/members/[id]/page.tsx` |
| POST | `/memberships/{id}/freezes/{freezeId}/cancel` | desk | — (UI gap) |
| POST | `/memberships/{id}/renew` | desk | `app/(operations)/members/[id]/page.tsx`, `components/members/member-workspace-panels.tsx` |
| POST | `/memberships/{id}/resume` | desk | `app/(operations)/members/[id]/page.tsx` |

#### operations (15)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/announcements` | session | `app/(training)/announcements/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/announcements` | management | `app/(training)/announcements/page.tsx` |
| PATCH | `/announcements/{id}` | management | — (UI gap) |
| GET | `/assets` | maintenanceAccess | `app/(training)/assets/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/assets` | management | `app/(training)/assets/page.tsx` |
| PATCH | `/assets/{id}` | management | `app/(training)/assets/page.tsx` |
| GET | `/expenses` | management | `app/(revenue)/expenses/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/expenses` | management | `app/(revenue)/expenses/page.tsx` |
| POST | `/expenses/{id}/void` | management | `app/(revenue)/expenses/page.tsx` |
| GET | `/inventory` | desk | `app/(training)/inventory/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/inventory` | management | `app/(training)/inventory/page.tsx` |
| POST | `/inventory/{id}/movements` | management | `app/(training)/inventory/page.tsx` |
| GET | `/maintenance` | maintenanceAccess | `app/(training)/assets/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/maintenance` | management | `app/(training)/assets/page.tsx` |
| PATCH | `/maintenance/{id}` | maintenanceAccess | `app/(training)/assets/page.tsx` |

#### platform (1)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/health` | public | `lib/api/schema.d.ts` |

#### portal (13)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| POST | `/consents/{id}/withdraw` | session | `app/(training)/assessments/page.tsx` |
| GET | `/members/{id}/assessments` | session | `app/(training)/assessments/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/members/{id}/assessments` | session | `app/(training)/assessments/page.tsx` |
| GET | `/members/{id}/consents` | session | `app/(training)/assessments/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/members/{id}/consents` | session | `app/(training)/assessments/page.tsx` |
| GET | `/members/{id}/workout-plans` | session | `app/(training)/workouts/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/members/{id}/workout-plans` | session | `app/(training)/workouts/page.tsx` |
| GET | `/portal/member` | portalRoles | `app/(portal)/portal/page.tsx`, `app/(training)/assessments/page.tsx`, `app/(training)/workouts/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/portal/member/deletion-request` | portalRoles | `app/(portal)/portal/page.tsx` |
| GET | `/portal/member/export` | portalRoles | `app/(portal)/portal/page.tsx`, `lib/api/schema.d.ts` |
| GET | `/portal/trainer` | portalRoles | `app/(portal)/portal/page.tsx`, `app/(training)/assessments/page.tsx`, `app/(training)/workouts/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/workout-plans/{id}/versions` | session | `app/(training)/workouts/page.tsx` |
| POST | `/workout-plans/{id}/versions/{versionId}/publish` | session | `app/(training)/workouts/page.tsx` |

#### privacy (8)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/admin/reconciliation-incidents` | owners | `app/(admin)/admin/reconciliation/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/admin/reconciliation-incidents/{id}/resolve` | owners | `app/(admin)/admin/reconciliation/page.tsx` |
| POST | `/admin/reconciliation-incidents/run` | owners | `app/(admin)/admin/reconciliation/page.tsx` |
| POST | `/members/{id}/privacy-export` | owners | `app/(admin)/retention/page.tsx` |
| GET | `/privacy-exports/{token}` | owners | `app/(admin)/retention/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/retention/confirm-delete` | owners | `app/(admin)/retention/page.tsx` |
| GET | `/retention/due` | owners | `app/(admin)/retention/page.tsx`, `lib/api/schema.d.ts` |
| POST | `/retention/legal-holds` | owners | `app/(admin)/retention/page.tsx` |

#### reports (3)

| Method | Path | Access | UI callers |
| --- | --- | --- | --- |
| GET | `/insights/attention-list` | management | `app/(admin)/insights/page.tsx`, `lib/api/schema.d.ts` |
| GET | `/insights/summary` | management | `app/(admin)/insights/page.tsx`, `app/(operations)/overview/page.tsx`, `lib/api/schema.d.ts` |
| GET | `/reports/{name}` | management | `app/(admin)/reports/page.tsx`, `lib/api/schema.d.ts` |

---

## API consolidation plan

> **Status (2026-12-13):** C1 and C2 done (BFF). C4 started (MFA-reset screen). C3 and C5 not started.

Based on [api.md](api.md) (161 operations, verified frontend usage). Every proposal below was checked against two constraints: **preserve business functionality** and **preserve frontend compatibility**.

### 1. Findings

| Question | Answer, with evidence |
| --- | --- |
| Duplicate APIs (same method + path) | **0** |
| Obsolete / dead APIs | **0 confirmed.** 13 operations have no UI caller: 1 is the inbound payment webhook (external callers) and 12 are **UI gaps**, meaning spec features with a working, audited API but no screen (for example `POST /users/{id}/mfa-reset`, the Owner MFA recovery documented in RUNBOOK.md, and `POST /payments/{id}/allocate`, guardrail G-03). Deleting them would delete business functionality |
| Overlapping functionality | Three "export" operations look alike but serve different actors and legal purposes: `GET /members/{id}/export` (owner business export), `POST /members/{id}/privacy-export` (data-subject request with a signed download token) and `POST /portal/member/export` (self-service). **Keep all three**; share one implementation in .NET. `GET/PUT /preferences` (branch defaults, owners) and `/me/preferences` (per user) are different scopes, not duplicates |
| Chatty screens | Overview: **7 requests** on load. Member detail (manager): **6 requests** on mount, and static trainer/plan lists are refetched after every action. Each request repeats session authentication (1 DB query, and in coexistence a Supabase verification) and costs a Worker invocation |
| Versioning | Already `/api/v1`. No v2 is needed; additive changes stay in v1 |
| Pagination / filtering / sorting / search | Keyset pagination with signed cursors on all large lists; `limit` capped at 100; `q` search on members, leads, invoices, payments, users, audit, inventory, expenses; filters per list. Sorting is fixed per list, which is deliberate for index-friendly keyset pagination |
| Standard response / error structure | Lists `{ items, nextCursor }`; errors RFC 7807 with stable `type` codes and `traceId`. Already standard; preserved byte-exact in .NET |
| Batch operations | Present where the domain needs them: payment allocations (array), CSV import preview/apply, retention confirm-delete (member id array), biometric reconcile-all. No further batch endpoints are justified by current UI flows |

### 2. Changes

| # | Change | Type | Frontend change | Effect |
| --- | --- | --- | --- | --- |
| C1 | `GET /api/v1/overview/workspace`: returns the overview KPIs, insights summary (management only), renewals due, open invoices, today's classes, active plan count and recent audit (owners) in one response | **New aggregated read** | `overview/page.tsx` replaces 7 calls with 1 | 7 → 1 requests per dashboard load; 6 fewer session checks and Worker invocations |
| C2 | `GET /api/v1/members/{id}/workspace`: profile, messaging consent, biometric state/mappings (management), plus trainers and plans only when `?include=options` | **New aggregated read** | `members/[id]/page.tsx` mount uses 1 call; actions refresh only the profile | 6 → 1 on mount; 3 → 1 after each action |
| C3 | `ETag` + `If-None-Match` → `304` on low-churn lists (`/plans`, `/trainers`, `/classes`, `/branches`, `/settings`) | Additive (conditional GET) | none (browsers revalidate automatically with `private, no-cache`) | Fewer bytes; still one auth check per request |
| C4 | Build the 12 missing screens instead of deleting the APIs, prioritising `mfa-reset` (security) and `payments/{id}/allocate` (money) | UI work | new UI | Functionality already paid for becomes usable |
| C5 | Unify the three export implementations behind one .NET exporter | Internal refactor | none | Less code, one CSV-safety path |

**Not done, deliberately:**

- *(Superseded 2026-12-23: the owner asked for fewer addresses, so state changes of one record are now fields of its `PATCH` or `PUT`.)* **No renaming into a "pure" resource style** (for example `POST /memberships/{id}/freeze` → `PATCH /memberships/{id}` with a state field). Command-style sub-resources match the domain state machine and are idempotency-friendly; renaming would break the frontend and `schema.d.ts` for no runtime gain.
- **No GraphQL or BFF-per-screen layer.** Two aggregated reads cover the measured fan-out.
- **No removals.** The API surface is already lean for 17 domains.

### 3. Counts

| Metric | Value |
| --- | --- |
| Current operations | 161 |
| Target operations | **163** (161 + C1 + C2) |
| Status | **C1 and C2 implemented in the BFF (2026-12-13)**: `apps/web/src/server/api/workspaces.ts`; both screens switched. C3 (ETag/304) not started |
| Removed | 0 (none is obsolete; 12 need UI, 1 is external) |
| Consolidated call patterns | 2 screens: 13 frontend calls on load → 2 (C1, C2) |
| Contract | `packages/api-contract/openapi.json` gains 2 operations; existing operations unchanged |

### 4. Delivery

C1 and C2 are new BFF operations, so they follow the current rule ("new features go in the TypeScript BFF until the module has flipped"): implement in `features/admin.ts` / `features/members.ts`, add them to `openapi.json`, run `gen:api`, switch the two screens, and add demo-store parity. They are then ported with their modules (Insights in wave A, Members in wave C). Both reuse existing SQL, so business logic does not change; they are compositions of existing reads.

### 5. Review addendum (2026-12-13)

Re-checked against the code for the 2026-12-13 enterprise review (in git history):

- **Still 0 duplicate and 0 obsolete operations**; nothing qualifies for removal. The target stays **161 → 163**.
- **Naming:** command-style sub-resources (`/memberships/{id}/freeze`, `/payments/{id}/refunds`) are consistent across all modules. Renaming would break the frontend and the generated types for no runtime gain.
- **Standard response format** (lists `{ items, nextCursor }`, single resources as plain objects, RFC 7807 errors with `traceId`) is already uniform in both backends. Do not add an envelope (`{ success, data, error }`): it would touch all 161 operations and every page.
- **DTO problem found:** the frontend redeclares 33 response types by hand instead of using the generated `schema.d.ts`. Fix that before any DTO redesign (Roadmap R5).
- **Highest-value API change remains the two aggregated reads** (C1, C2): 13 requests on load become 2.

---

## API migration plan

> **Status (2026-12-13):** §2 pipeline implemented in .NET and tested. §5 parity: crypto vectors and contract diff exist; the backend-agnostic parity suite, golden snapshots and shadow traffic do not. §6 waves not started.

Contract: `packages/api-contract/openapi.json` (129 paths, 161 operations, 71 schemas). **Policy: preserve 100%.** Any intentional change needs an ADR, a frontend change in the same PR, and a contract version note.

### 1. Strangler mechanics

```text
nginx /api/v1/* ──► Forge.Api
                      ├─ endpoint migrated + flag ON  → .NET handler
                      └─ otherwise                    → YARP catch-all (Order=int.MaxValue) → web:3000/api/v1/* (legacy Next BFF)
```

- Feature flags per module: `Forge:Migration:Modules:Billing=true` (configuration, hot-reloadable). Turning a flag off is the rollback.
- YARP forwards cookies, headers and the body untouched, adds `X-Forwarded-*`, and the Next BFF runs with `FORGE_TRUST_PROXY=true`. The correlation ID is passed through.
- **Coexistence requirement**: both backends must accept the same session. The .NET API validates `forge_session` against `forge.sessions` (sha256 lookup, same SQL as `authenticate()`). Until Identity is migrated, it also verifies the Supabase access-token cookie (`sb-<ref>-auth-token`) through Supabase JWKS/JWT secret and checks `auth_user_id`/`auth_session_id`. This preserves today's binding exactly.
- CSRF validation is identical in both backends (shared `FORGE_APP_SECRET`).

### 2. Pipeline (order matters; mirrors `dispatch.ts`)

| # | .NET component | Current equivalent |
| --- | --- | --- |
| 1 | `ForwardedHeaders` (KnownProxies = nginx) | `FORGE_TRUST_PROXY` |
| 2 | `CorrelationMiddleware` (sets `TraceIdentifier`, `X-Correlation-ID`) | `traceId` |
| 3 | `RequestGuardMiddleware`: method-override headers → 400 `method-override-forbidden`; NUL in path → 400 `invalid-path` | dispatch preamble |
| 4 | Routing (404 problem `not-found` via a fallback endpoint) | `matchRoute` |
| 5 | Route-param guard (≤128 chars, no `\0\r\n<>'"\;`) → 400 `validation-error` | dispatch |
| 6 | `RateLimiter` policies `auth` 30/min per IP, `write` 60/min, `read` 180/min per session-hash or IP → 429 `rate-limit-exceeded` + `Retry-After`. `/health` exempt | `burstThrottle` |
| 7 | `OriginCsrfFilter` (writes, except `/webhooks/*`) | `validateCsrfRequest` |
| 8 | Authentication: cookie JWT → session check; no cookie on non-public → 401 `unauthenticated` without touching the DB | `hasValidSessionCookie` |
| 9 | Anonymous `GET /session` fast path (mint CSRF, no DB) | dispatch |
| 10 | `MustChangePasswordFilter` (allow `/session`, `/auth/logout`, `/auth/change-password`, `/health`) → 403 `password-change-required` | `authorize` |
| 11 | Authorization policy by role group → 403 | `route.access` |
| 12 | Endpoint filters: `IfMatchFilter`, `IdempotencyFilter`, validation | `matchVersion`, `idempotent` |
| 13 | `ForgeExceptionHandler`: SQLSTATE mapping, 500 `internal-error`, DB down → 503 `service-unavailable`; log route + SQLSTATE only | `problemFor` |
| 14 | Response headers: `Cache-Control: private, no-store, no-cache, must-revalidate`, `Pragma: no-cache`, `nosniff` | `makeContext` |

### 3. Endpoint mapping conventions

| Current | .NET |
| --- | --- |
| `{ method: "GET", path: "/members/{id}", access: staff, handler }` | `group.MapGet("/members/{id}", Handler).RequireAuthorization(Policies.Staff).WithName("GetMember")` |
| `access: "public"` | `.AllowAnonymous()` |
| `access: "session"` | `.RequireAuthorization(Policies.Session)` |
| `created(context, "/members/x", body)` | `TypedResults.Created("/api/v1/members/x", body)` |
| `context.respond(null, 204)` | `TypedResults.NoContent()` |
| `etag(context, version)` | `httpContext.Response.Headers.ETag = $"\"{version}\""` |
| CSV/stream responses | `Results.Stream` with `text/csv; charset=utf-8` + `Content-Disposition` (same filenames) |
| Problem helpers (`invalid`, `missing`, `conflict`, `forbidden`) | `throw new ForgeProblem(status, code, detail)` → handled centrally |

**OpenAPI fidelity**: operation IDs, schema names (`SessionResponseDto`, `ProblemDetails`, …), nullable and union types (`integer | string` for money inputs) are kept through document transformers. CI step: generate `openapi.json` at build time (`Microsoft.Extensions.ApiDescription.Server`), normalize it, and diff it against `packages/api-contract/openapi.json`.

### 4. JSON serialization rules

- `System.Text.Json` web defaults (camelCase). **Unknown properties are ignored**, as in the BFF (T-11): read bodies with `JsonBody` + `Input.*`; never enable `UnmappedMemberHandling.Disallow`.
- **Value types must match current responses per field.** Today some `bigint`/`numeric`/`date` values are strings (pg parsers) and others are numbers (`Number(...)`). The golden-snapshot suite records the JSON **type** of every field. Custom converters (`LongAsStringConverter`, `LocalDateConverter yyyy-MM-dd`) are applied per DTO property to reproduce it.
- Timestamps: ISO 8601 UTC with `Z` and millisecond precision, as JS `toISOString()` produces. Use a NodaTime `Instant` converter with the pattern `uuuu-MM-ddTHH:mm:ss.fffZ`.
- Null handling: emit `null` (not omitted) where current responses include null keys.

### 5. Parity verification

1. **Backend-agnostic API suite** (`Forge.Contract.Tests`, xUnit, `HttpClient` with a configurable base URL): one scenario per operation and role, covering happy and failure paths. It is first run against the **Next BFF** to freeze expectations, then against .NET.
2. **Golden snapshots**: status, selected headers, body with volatile fields masked (ids, timestamps, traceId).
3. **Shadow traffic** (optional, staging): nginx `mirror` of read-only GETs to .NET and a diff report.
4. **Existing Playwright E2E** against the Compose stack.
5. **Exit criterion per module**: 100% of its operations pass parity, E2E is green, p95 is within budget, the flag has been ON in staging for at least 1 week with no new error codes.

### 6. Migration waves (order by risk and dependency)

| Wave | Modules | Ops | Reason for order |
| --- | --- | --- | --- |
| A | Health, Reports, Insights/overview (read), announcements, branches (read), audit (read) | ~12 | Read-only. Proves the pipeline, auth coexistence and JSON fidelity |
| B | Plans/Trainers/Renewals, Classes, Operations (inventory, assets, maintenance, expenses, check-ins), Leads | ~50 | CRUD with ETag and append-only; moderate risk |
| C | Members, Memberships (enrollment), Portal | ~30 | Core lifecycle; depends on wave-B patterns |
| D | Billing | 9 | Money. Needs idempotency, locks and reconciliation proven |
| E | Privacy, Imports | 10 | Irreversible operations, plus importer role and CSV |
| F | Biometrics, Integrations | 27 | Crypto compatibility, outbound and inbound HTTP |
| G | Accounts/Organization writes, Identity, MFA | ~32 | Session issuance moves to .NET last; enables the Supabase Auth exit |

### 7. Justified improvements (opt-in, after parity, separately versioned)

- `Problem.type` base URI `https://forge.invalid/problems/` could become a real documentation URL. This is cosmetic, so defer it.
- Bearer JWT for future native or mobile clients (same issuer) with no browser impact.
- `ETag` on more GET resources for conditional requests (additive).

---

## Module migration catalog

> **Status (2026-12-13):** 0 of 17 modules ported (Health only). Argon2id hasher (Identity) and test support exist ahead of their modules.

For every current module: what it does, its dependencies, the .NET target, PostgreSQL notes, the API mapping, the complexity (S/M/L/XL) and the risks. Operation counts come from the route registry (161 total = 160 feature routes + `/health`). Paths are relative to `/api/v1` and **do not change**.

Common to all modules: endpoints in `Forge.Api/Endpoints/<Module>Endpoints.cs`, use cases in `Forge.Application/<Module>`, EF configurations in `Persistence/Configurations/<Module>`, validators reproducing `input.ts` messages, `IAuditWriter` in the same transaction, branch filter via `ICurrentBranch`.

---

#### 1. Identity (`features/identity/routes.ts`, `session.ts`, `credentials.ts`, `mfa.ts`): 12 ops · **XL**
- **Purpose**: Setup, login and logout, session probe (`GET /session` + CSRF mint), change password, branch switch, `GET/… /me`, Owner TOTP MFA (setup, verify, challenge, recovery codes, reset).
- **Depends on**: Supabase Auth (password check, provisioning), `users`, `sessions`, `setup_tokens`, `mfa_*`, `auth_throttles`; crypto (HMAC, sha256, AES-GCM).
- **Target**: `Security/SessionStore`, `JwtIssuer` (cookie JWT, T-06), `CsrfService` (same HMAC), `IPasswordHasher` (**Argon2id** + bcrypt fallback with the `forge-h:` sha384 rule; implemented and tested in `Security/Passwords`), `TotpService` (RFC 6238, ±1 step, replay guard via `matchedStep`), `MfaCrypto` (exact envelope format), login throttle on `auth_throttles`.
- **PostgreSQL**: add `users.password_hash`, `password_hash_alg`. Drop the FK `users.auth_user_id → auth.users` at Supabase exit. Keep `sessions.auth_session_id` nullable during coexistence.
- **API mapping**: 1:1. Cookies `forge_session`/`forge_csrf` unchanged. New `forge_access` cookie is invisible to the frontend.
- **Risks**: lockout of all users after the hash migration → **mitigation**: test vectors from real Supabase bcrypt hashes (including >72-byte and `forge-h:` passwords), dual-verify window, Owner recovery runbook. Session coexistence with the Next BFF → migrate this module **last** (see roadmap).

#### 2. Organization + Accounts + Insights (`admin.ts`): 20 ops · **L**
- **Purpose**: branches (list, create), settings (get/patch), workspace and per-user preferences (`/preferences`, `/me/preferences`), users (CRUD, disable/enable, reset-password, branch assignments, session list/revoke), audit read, overview, insights summary/attention list.
- **Depends on**: Identity (sessions, step-up), advisory locks (`forge-branch-names`, `forge-active-owners`, `account:{email}`), Supabase Auth admin (user create/update).
- **Target**: split into three modules (Organization, Accounts, Insights). Provisioning moves to `IAccountProvisioner` (local hash). Advisory locks via `ExecuteSqlAsync("SELECT pg_advisory_xact_lock(hashtext({0}))")`.
- **PostgreSQL**: `hashtext()` key strings must match **exactly** during coexistence (both backends lock the same keys). Overview and insights SQL is aggregate-heavy, so keep it as raw SQL.
- **Risks**: last-Owner protection race → port with the same lock key, and add a concurrency test.

#### 3. Members (`members.ts`): 11 ops · **L**
- **Purpose**: list/search (trigram, keyset), create, get, patch (ETag), delete-check, delete, history, export, deletion-requests, anonymize, assign trainer.
- **Depends on**: Memberships, Billing (export), Identity (portal user disable), `auth_erasure_tasks` (Supabase user deletion), Leads (scrub converted leads), Privacy.
- **Target**: `Member` aggregate, `MemberSearchQuery` (raw SQL on `search_text` GIN index), `AnonymizeMember` use case. Auth erasure becomes a Hangfire job (local user scrub after Supabase exit).
- **PostgreSQL**: member code sequence `member_sequences` (row lock), `search_text` stored generated column, E.164 phones.
- **Risks**: anonymization blast radius (G-07) → golden test comparing DB state before and after, field by field.

#### 4. Memberships (`memberships.ts`): 6 ops · **L**
- **Purpose**: `POST /enrollments` (new member or `memberId`), renew, freeze, resume, cancel freeze, cancel.
- **Depends on**: Plans (versions), Billing (invoice creation), PL/pgSQL `cancel_membership`, `append_membership_event`, `reconcile_member`.
- **Target**: `Membership` aggregate + `MembershipStateMachine` (domain), calling the routines through `IMembershipLifecycle` in phase 1. Enrollment uses `IdempotencyFilter`.
- **PostgreSQL**: `end_date ≥ start_date`, EXCLUDE on freezes, events append-only.
- **Risks**: date-boundary bugs (gym day versus UTC) → NodaTime `LocalDate`, and parity tests run at branch-timezone midnight boundaries.

#### 5. Catalog → Plans, Trainers, Renewals (`catalog.ts`): 13 ops · **M**
- **Purpose**: plans (list, get, create, patch, versions, archive; Owner-only writes), trainers (list, get, create, patch, availability CRUD), renewals list + follow-ups (create, close).
- **Target**: three modules. `PlanVersion` is immutable.
- **Risks**: low. Follow-up close idempotency.

#### 6. Billing (`billing.ts`): 9 ops · **XL (business-critical)**
- **Purpose**: invoices (list, create, get, void), payments (list, create with allocations, get, allocate credit, refund).
- **Depends on**: Members, Memberships, advisory locks, idempotency, append-only grants, invoice sequences.
- **Target**: `Invoice` and `Payment` aggregates. Writes use **set-based raw SQL** (`unnest` arrays, as today) inside an EF transaction. `Money` value object (long minor units + ISO currency).
- **PostgreSQL**: `forge_runtime` has no UPDATE on `payments`, `payment_allocations`, `refunds`, so EF must never track-and-update them. Map them as **insert-only** (a SaveChanges interceptor throws on Modified/Deleted). Advisory lock `hashtextextended('payment:'||branch||':'||id,0)`.
- **API mapping**: amounts accept integer or string in requests. Responses keep the current numeric/string types per field (golden snapshot).
- **Risks**: double-charging, rounding and currency mismatch → property-based tests on allocation and refund math, idempotency replay tests, nightly reconciliation diff (Node versus .NET) during shadow run.

#### 7. Classes (`classes.ts`): 11 ops · **M**
- **Purpose**: classes CRUD/cancel, bookings list/create/cancel.
- **Depends on**: AccessPolicy (`member_access_status`), Trainers.
- **Risks**: capacity race → `SELECT … FOR UPDATE` on the class row (same as today).

#### 8. Operations (`operations.ts`): 15 ops · **M**
- **Purpose**: check-ins (+ overrides), attendance list, inventory (+ movements), assets, asset maintenance, expenses (+ void), announcements.
- **Target**: split by aggregate inside the module. Check-in is a hot path, so use an EF compiled query plus a direct routine call.
- **PostgreSQL**: `inventory_movements` and `expenses` are append-only. The no-negative-stock rule locks the parent item.
- **Risks**: check-in latency (p95 ≤ 300 ms) → benchmark gate.

#### 9. Leads (`leads.ts`): 10 ops · **M**
- **Purpose**: list, get, create, patch, stage, activities, convert (links an enrollment).
- **Risks**: conversion must reuse the Memberships enrollment use case. Do not duplicate it.

#### 10. Portal (`portal.ts`): 13 ops · **M**
- **Purpose**: member and trainer portal data, consents (list, withdraw), assessments, workout plans + versions + publish, member self-export, deletion request.
- **PostgreSQL / Privacy**: return 404 (not 403) for non-assigned staff. Consent gate.
- **Risks**: information leakage → authorization matrix tests per role × endpoint (generated from the current Vitest penetration suite).

#### 11. Privacy (`privacy.ts`): 8 ops · **L**
- **Purpose**: member privacy export, export download by token, retention due list, confirm delete (scrub + tombstone), legal holds, reconciliation incidents (list, run, resolve).
- **Depends on**: `retention_candidates()`, `reconcile_ledgers()`, `export_artifacts`, `privacy_action_tombstones`.
- **Target**: export artifacts stay synchronous as today (a Hangfire job only if size requires it later). Expiry stays in `run_maintenance()` → `MaintenanceJob`.
- **Risks**: irreversible scrub → dry-run parity on a restored copy before enabling.

#### 12. Reports (`reports.ts`): 3 ops · **S**
- **Purpose**: `GET /reports/{name}` (JSON/CSV), insights.
- **Target**: raw SQL queries ported verbatim. CSV via `SafeCsvWriter`. Streaming with `COPY … TO STDOUT` through `NpgsqlConnection.BeginTextExport`.
- **Risks**: 30-day report must stay ≤ 3 s p95.

#### 13. Imports (`imports.ts` + edge function): 2 ops · **M**
- **Purpose**: CSV member import, preview (≤ 5 MiB) and apply (Owner).
- **Target**: in-process `CsvPreviewService` (CsvHelper streaming, libphonenumber-csharp) using a **separate `NpgsqlDataSource` with the `forge_importer` role**, calling `forge.create_import_preview` unchanged. Apply calls `forge.apply_import_preview`.
- **Risks**: phone normalization differences between libphonenumber-js and libphonenumber-csharp → shared fixture CSV with expected E.164 output. Multipart and raw body limits are set at nginx and Kestrel.

#### 14. Biometrics (`biometrics.ts` + `platform/biometric-*`): 17 ops · **L**
- **Purpose**: TimeWatch iDMS connector config, device sync, time sync, pull logs, commands, device users, member mappings (+ resync), punches (list, ingest, resolve), revoke/reinstate device, reconcile-all.
- **Target**: typed `IdmsClient` behind the SSRF handler (LAN allowed per connector). `PunchClassifier` as a pure domain function. Long pulls become Hangfire jobs, while the endpoints keep their synchronous response contract.
- **PostgreSQL**: replay-safe unique keys on punch events.
- **Risks**: `frg_bio1/2` decryption compatibility → cross-language test vectors. Docker network reachability to the gym LAN → `network_mode`/routing documented in the Docker plan.

#### 15. Integrations (`integrations.ts`): 10 ops · **L**
- **Purpose**: provider connectors per category (payment, messaging), payment webhooks (inbound, public, HMAC), webhook event list, reminders (list, dispatch), messaging consent. (The accounting export was removed 2026-12-24.)
- **Target**: webhook endpoint reads the **raw body** (`EnableBuffering` + `PipeReader`) before verification, then verifies the Razorpay signature (`X-Razorpay-Signature`, hex HMAC-SHA256 of the raw body). `ReminderDispatchJob` (Hangfire) with the same backoff formula (`computeRetryBackoffSeconds`). The dispatch endpoint enqueues and returns the same payload.
- **Risks**: signature verification over re-serialized JSON → always use raw bytes, and test with provider sample payloads.

#### 16. Platform / health: 1 op · **S**
- `GET /health` → `MapHealthChecks` with an NpgSql check, returning the **same JSON body** (`status`, `database`, `timestampUtc`). It stays public.

---

### Complexity summary

| Complexity | Modules |
| --- | --- |
| XL | Identity, Billing |
| L | Organization/Accounts/Insights, Members, Memberships, Privacy, Biometrics, Integrations |
| M | Plans/Trainers/Renewals, Classes, Operations, Leads, Portal, Imports |
| S | Reports, Health |

---

## Frontend integration plan

> **Status (2026-12-13):** Phase 1 items done (`output: standalone`, `Dockerfile.web`). Dev rewrite and Phase 8 removals not done.

**Principle:** the frontend should not notice the backend change. Today it calls only relative, same-origin `/api/v1/*` URLs through `useSession().apiFetch` (`apps/web/src/shared/auth/session-context.tsx`) and the typed `openapi-fetch` client. No page or component imports `@/server/*`; the only importer is `app/api/v1/[...path]/route.ts`. This makes a transparent swap feasible.

### 1. Compatibility contract (must hold at every phase)

| Item | Requirement |
| --- | --- |
| Origin | UI and API stay on the **same origin** (nginx path routing). No CORS, no change to `SameSite=Lax` cookies |
| Cookies | `forge_session`, `forge_csrf` keep their names, formats and lifetimes. New `forge_access` is HttpOnly and ignored by the frontend |
| CSRF | `GET /api/v1/session` returns `csrfToken`; the frontend sends `X-CSRF-TOKEN` on writes. The algorithm stays the same |
| Session JSON | `SessionResponseDto` unchanged (`authenticated`, `user{id,displayName,role,permissions[]}`, `branchId`, `branchName`, `expiresAt`, `csrfToken`, `mustChangePassword`) |
| Errors | problem+json shape and `type` codes unchanged. `ApiProblemError` relies on `status`, `detail` and `title` |
| Status codes | 401 → sign-in redirect, 403 `password-change-required` → change-password flow, 428/412 ETag flows, 409 conflicts, 429 `Retry-After` |
| Pagination | `{ items, nextCursor }`. Cursor is opaque to the client |
| Types | `src/lib/api/schema.d.ts` regenerated from `packages/api-contract/openapi.json` must produce **no TypeScript diff** at cutover |

### 2. Changes required in `apps/web/` (minimal and late)

| When | Change | Why |
| --- | --- | --- |
| Phase 1 | `next.config.ts`: add `output: "standalone"` | Docker image |
| Phase 1 | Add `apps/web/Dockerfile` (or `infra/docker/Dockerfile.web`) | Containerization |
| Phase 1 | `app/api/health/route.ts`: in server mode report the web layer only (no DB env needed) | The web container no longer holds DB or Supabase config after cutover. `/api/v1/health` remains the DB check |
| Phase 8 | Delete `src/server/**`, `src/app/api/v1/**`, `apps/web/tests/{unit,integration}/server/**` (moved to xUnit), deps `@supabase/*`, `pg`, `pg-copy-streams`, `server-only`, `@opennextjs/cloudflare`, `wrangler` | Decommission the legacy BFF |
| Phase 8 | Remove server env vars from `apps/web/.env.example`; keep `NEXT_PUBLIC_FORGE_MODE` | Hygiene |
| Optional | `next.config.ts` CSP `connect-src 'self'` unchanged (same origin) | — |

**No page, component, hook or style changes are planned.** Demo mode (`NEXT_PUBLIC_FORGE_MODE=demo`) is untouched and needs no backend.

### 3. Development workflow

- `docker compose -f infra/docker/compose.dev.yaml up postgres api worker` and `npm run dev` (port 3000). The Next dev server proxies `/api/v1/*` to `http://localhost:8080` through a **dev-only** rewrite in `next.config.ts` (`rewrites()` when `FORGE_API_ORIGIN` is set). This keeps the browser same-origin.
- Alternatively, run the whole stack behind nginx on `https://forge.localhost`.
- `npm --prefix apps/web run gen:api` continues to work. The source is `packages/api-contract/openapi.json`, which is now produced by the .NET build and diffed in CI.

### 4. Verification

1. **Type parity**: regenerate `schema.d.ts` from the .NET document and require `git diff --exit-code`.
2. **E2E parity**: run the existing Playwright suites `m2-server.spec.ts` and `m3-operations.spec.ts` (+ axe) against the Compose stack, in CI, on every PR in the `apps/api/` tree.
3. **Shadow comparison** (Phases 3–7): the parity harness replays recorded requests against both backends and diffs status, headers and JSON (see `api.md` §5).
4. **Manual smoke** per release: sign-in, Owner MFA, branch switch, enrollment, payment + refund, check-in, class booking, CSV preview/apply, privacy export, offline page.

### 5. PWA and caching

`public/sw.js` already excludes `/api/*` and authenticated HTML. The API keeps sending `Cache-Control: private, no-store, no-cache, must-revalidate`. nginx must not add caching to `/api/`.
