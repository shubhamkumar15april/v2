# Forge business domains

Forge runs one or more **gym branches**. Every business record is branch-scoped. Roles: `owner`, `manager`, `reception`, `trainer`, `member` (groups in `apps/web/src/server/domain/access.ts`: `owners`, `management` = owner+manager, `desk` = +reception, `staff` = +trainer). Requirement IDs (`FR-*`, `AC-*`, policy defaults `D-01`–`D-34`) are defined in `docs/product/spec.md`.

## Domains

| Domain | Server module | UI routes | Core tables | Responsibilities |
| --- | --- | --- | --- | --- |
| **Identity & access** | `features/identity/*`, `admin.ts` (users) | `/login`, `/setup`, `/accounts`, `/my-account` | `users`, `user_branches`, `sessions`, `setup_tokens`, `mfa_*`, `auth_throttles` | First-run setup token, sign-in, sessions, branch switch, password policy and admin resets, Owner/Manager TOTP MFA + recovery codes (Owners reset others from Accounts), session revocation |
| **Branches & settings** | `admin.ts`, `branch-admin.ts`, `branches.ts` | `/settings/*`, `/branches` | `branches`, `settings` | Branch creation, editing, closing and reopening, change history, all-branches comparison, branch settings, workspace and per-user preferences |
| **Members** | `members.ts` | `/members`, `/members/view?id=…`, `/members/new` | `members`, `member_sequences` | Member CRUD, search (trigram), history, trainer assignment, export, delete-check, anonymization |
| **Memberships & plans** | `memberships.ts`, `catalog.ts` (plans, renewals) | `/enroll`, `/plans`, `/renewals` | `plans`, `plan_versions`, `memberships`, `membership_events`, `freezes`, `renewal_follow_ups` | Enrollment, renew, freeze/resume, cancel, versioned plans, renewal follow-ups. DB routines drive status transitions |
| **Billing & ledger** | `billing.ts` | `/billing`, invoice/payment detail | `invoices`, `invoice_lines`, `invoice_sequences`, `payments`, `payment_allocations`, `refunds`, `payment_refund_requests` | Invoices, voids, payments, allocation of credit, refunds. Append-only, idempotent, same-currency only |
| **Attendance & classes** | `operations.ts`, `classes.ts` | `/attendance`, `/classes` | `attendance`, `classes`, `bookings` | Desk check-in (access status check, overrides), class scheduling, capacity bookings |
| **Trainers & training** | `catalog.ts` (trainers), `portal.ts` | `/trainers`, `/workouts`, `/assessments` | `trainers`, `trainer_availability`, `trainer_assignments`, `workout_plans`, `workout_plan_versions`, `assessments`, `consents` | Trainer roster/availability; versioned workout plans; health assessments gated by active consent and stored encrypted (`frg_hd1`) |
| **Facility operations** | `operations.ts` | `/inventory`, `/assets`, `/expenses`, `/announcements` | `inventory_items`, `inventory_movements`, `assets`, `maintenance_tasks`, `expenses`, `announcements` | Stock movements (no negative stock), asset maintenance, expenses, staff announcements |
| **Leads (CRM)** | `leads.ts` | `/leads` | `leads`, `lead_activities` | Pipeline stages, activities, conversion to member |
| **Reporting & insights** | `reports.ts`, `admin.ts` (overview/insights) | `/overview`, `/insights`, `/reports` | reads across ledgers | Desk overview KPIs, attention lists, named reports, CSV export |
| **Member/trainer portal** | `portal.ts` | `/portal` | members, plans, consents | Self-service view, consent withdrawal, data export, deletion request |
| **Privacy & compliance** | `privacy.ts`, `members.ts` | `/retention`, `/admin/reconciliation`, `/audit` | `legal_holds`, `deletion_requests`, `privacy_action_tombstones`, `export_artifacts`, `audit_events`, `reconciliation_incidents` | Retention purge (3-year assessment default), legal holds, privacy exports, audit log, ledger reconciliation incidents |
| **Data import** | `imports.ts` + edge function | `/members/import` | `import_previews` | CSV preview (validated, phone-normalized) then Owner apply |
| **Biometrics (M5)** | `biometrics.ts`, `platform/biometric-*` | `/attendance/devices`, `/attendance/punches` | `biometric_connectors`, `biometric_devices`, `biometric_member_mappings`, `biometric_punch_events` | TimeWatch iDMS devices, member enrollment on devices, punch ingestion → attendance or review queue |
| **External connectors (M5)** | `integrations.ts`, `online-payments.ts`, `platform/razorpay.ts` | Payments › Pay now setup, `/messages` | `provider_connectors`, `payment_requests`, `payment_webhook_events`, `reminder_jobs`, `messaging_consents` | Pay now (Razorpay payment links), payment webhooks + reconciliation, SMS/WhatsApp/email reminders with consent |

## Critical workflows

1. **First run** — operator runs `npm run supabase:setup` → single-use 24 h setup token → `/setup` creates first branch + Owner.
2. **Enroll a member** — `/enroll` → `POST /enrollments` (new member or `memberId`) → membership + invoice (idempotent) → payment at `/billing`.
3. **Take payment / refund** — `POST /payments` (allocates to invoices; leftover credit stays on the payment) → `POST /payments/{id}/refunds` (Owner only, exact deallocation rules; `throughProvider` has Razorpay send the money back, see [payments-and-integrations.md](payments-and-integrations.md)).
4. **Daily desk** — `/overview` KPIs, `POST /check-ins` (blocked if membership not active), class bookings, renewals follow-up.
5. **Membership lifecycle** — automatic every 15 min: scheduled → active → frozen/resumed → cancelled/expired, by branch-local gym day.
6. **Lead conversion** — lead stages → `POST /leads/{id}/convert` → enrollment with `memberId`.
7. **Privacy** — retention due → confirm delete (scrub + tombstone), anonymize member (also disables portal user), privacy export by token.
8. **Backup/restore** — encrypted backup + separate tombstone backup; restore replays tombstones before commit.

## Business rules worth remembering

- Money is integer **minor units**; payment and invoice currency must match.
- Ledgers (`payments`, `payment_allocations`, `refunds`, `expenses`, `inventory_movements`, `lead_activities`) are append-only — corrections are new rows.
- Cancelled memberships are not renewed; re-enroll instead. `end_date >= start_date` is a DB constraint.
- Assessments/workout plans need active consent and are hidden from non-assigned staff (404, not 403).
- Policy defaults `D-01`–`D-34` (defined in `FORGE_SPEC.md` Part 2 §5) apply until the Owner signs Appendix A. **Proposed, active by default:** `D-03`, `D-15`, `D-23`, `D-27`, `D-30`–`D-33`. **Open, using the listed default:** `D-01`, `D-02`, `D-04`–`D-14`, `D-16`–`D-22`, `D-24`–`D-26`, `D-28`, `D-29`, `D-34`. **Need legal sign-off:** `D-25` (3-year retention of health/assessment data, and whether `workout_plan_versions` is purged with it) and `D-19` (whether a lead `trial_booked` takes a class seat or is only a CRM timestamp).
