# Domain model (DDD view)

Derived from the `forge` schema, `server/features/*` and `docs/FORGE_SPEC.md`. Everything except the platform-level entities is **branch-scoped** (`branch_id`).

## 1. Bounded contexts

| Context | Type | Owns tables | Upstream of |
| --- | --- | --- | --- |
| **Identity & Access** | Generic (security-critical) | `users`, `user_branches`, `sessions`, `setup_tokens`, `mfa_credentials`, `mfa_recovery_codes`, `mfa_challenges`, `auth_throttles`, `auth_erasure_tasks` | all |
| **Organization** (branches, settings, preferences) | Supporting | `branches`, `settings` (+ preference JSON) | all |
| **Membership** (members, plans, memberships) | **Core** | `members`, `member_sequences`, `plans`, `plan_versions`, `memberships`, `membership_events`, `freezes`, `renewal_follow_ups` | Billing, Attendance, Portal, Privacy |
| **Billing** (ledger) | **Core** | `invoices`, `invoice_lines`, `invoice_sequences`, `payments`, `payment_allocations`, `refunds` | Reporting, Integrations |
| **Attendance & Scheduling** | **Core** | `attendance`, `classes`, `bookings` | Reporting |
| **Training** | Supporting | `trainers`, `trainer_availability`, `trainer_assignments`, `workout_plans`, `workout_plan_versions`, `assessments`, `consents` | Portal, Privacy |
| **Facility Operations** | Supporting | `inventory_items`, `inventory_movements`, `assets`, `maintenance_tasks`, `expenses`, `announcements` | Reporting |
| **Sales (Leads/CRM)** | Supporting | `leads`, `lead_activities` | Membership (conversion) |
| **Privacy & Compliance** | Generic (regulatory) | `legal_holds`, `deletion_requests`, `privacy_action_tombstones`, `export_artifacts`, `reconciliation_incidents`, `audit_events` | — |
| **Data Import** | Supporting | `import_previews` | Membership |
| **Reporting & Insights** | Read model | none (reads across contexts) | — |
| **Biometric Devices** | Integration | `biometric_connectors`, `biometric_devices`, `biometric_member_mappings`, `biometric_punch_events` | Attendance |
| **External Connectors** | Integration | `provider_connectors`, `payment_webhook_events`, `reminder_jobs`, `messaging_consents` | Billing, Membership |
| **Platform** | Technical | `idempotency_records`, `job_runs`, `job_checkpoints`, `data_protection_keys` (new) | all |

`maintenance_tasks` belongs to Facility Operations: it is asset maintenance (`asset_id`, `due_on`), not job maintenance.

## 2. Aggregates and invariants

| Aggregate (root) | Children / value objects | Invariants to preserve |
| --- | --- | --- |
| **User** | branch assignments, MFA credential, recovery codes | Unique email. At least one active Owner (advisory lock `forge-active-owners`). Admin reset ⇒ `must_change_password`, rotated security stamp, all sessions revoked. Disabled users cannot authenticate |
| **Session** | — | Idle ≤ 30 min (sliding, touched ≥ 60 s), absolute ≤ 12 h, revocable, bound to a user and an active branch |
| **Branch** | Settings (timezone, currency) | Unique names (advisory lock `forge-branch-names`). Timezone defines the **gym day** |
| **Member** | member code (sequence per branch), PhoneNumber (E.164), consents | Trigram-searchable. Anonymization also disables the linked portal user, scrubs PII and scrubs converted leads. Delete is allowed only when `delete-check` passes |
| **Plan** | PlanVersion (immutable price/duration) | Owner-only changes. Archived plans are not sellable. Enrollment references a **version** |
| **Membership** | MembershipEvent (append-only), Freeze | State machine `scheduled → active ⇄ frozen → cancelled / expired`. `end_date ≥ start_date`. Cancelled memberships are not renewed (re-enroll instead). Freeze windows do not overlap (EXCLUDE). The lifecycle runs by gym day |
| **Invoice** | InvoiceLine, invoice number (sequence per branch) | Void is management-only. Total = sum of lines. Currency matches the payment |
| **Payment** | PaymentAllocation, Refund (all append-only) | Allocations ≤ amount. Same currency. Refund deallocation = exact `refund − unallocated`. Serialized by advisory lock `payment:{branch}:{id}`. Idempotent |
| **Class** | Booking | Capacity. Cancellation cascades to bookings. Booking requires eligible access |
| **Attendance (check-in)** | Override | Allowed only when `forge.member_access_status` permits. Override is management-only and audited |
| **InventoryItem** | InventoryMovement (append-only) | Stock never below zero (parent row lock, then sum) |
| **Expense** | — | Append-only. Void creates a correction |
| **Lead** | LeadActivity (append-only) | Stage transitions. Conversion links `converted_member_id` |
| **WorkoutPlan** | WorkoutPlanVersion | Publish creates a version. Visible only to the assigned trainer and the member. Needs active consent |
| **Assessment** | measures (JSON) | Needs active consent. Hidden (404) from non-assigned staff. Retention scrub: `measures={}`, `notes=NULL`, `deleted_at`, tombstone |
| **LegalHold / DeletionRequest** | Tombstone | A legal hold blocks the retention purge. Tombstones replay after restore |
| **ImportPreview** | rows (validated) | Created only by the importer role. Applied once by an Owner |
| **BiometricConnector** | Device, MemberMapping, PunchEvent | Encrypted API key (`frg_bio1/2`). Punch ingestion is replay-safe. Unmatched punches go to the review queue. Revoked devices are ignored |
| **ProviderConnector** | WebhookEvent, ReminderJob, MessagingConsent | Disconnected by default. HMAC-verified webhooks are processed once. Reminders only with opt-in consent, with exponential backoff |
| **IdempotencyRecord** | — | `(branch,user,key)` unique. 24 h TTL. Fingerprint match required |

## 3. Domain services and policies

- **MembershipLifecycleService**: wraps `forge.run_membership_lifecycle()` / `reconcile_member()` in phase 1, and is ported later.
- **AccessPolicy**: wraps `forge.member_access_status()` (check-in, booking).
- **LedgerReconciliationService**: wraps `forge.reconcile_ledgers(branch)` and produces `reconciliation_incidents`.
- **RetentionPolicy**: `forge.retention_candidates()` plus the 3-year default (`D-25`) and legal holds.
- **GymCalendar**: branch-local `LocalDate` math (port of `server/domain/dates.ts`).
- **PunchClassifier**: port of `platform/biometric-punches.ts` (pure function; port first, with table-driven tests).
- **Policy defaults `D-01`–`D-34`**: keep them as configuration (`settings`) where the code makes them configurable. Do not hard-code new defaults.

## 4. Domain events (new, in-process)

`MemberEnrolled`, `MembershipStateChanged`, `PaymentRecorded`, `PaymentRefunded`, `InvoiceVoided`, `MemberAnonymized`, `CheckInRecorded`, `PunchIngested`, `ConsentWithdrawn`, `RetentionPurged`. They are used for audit writing (same transaction, outbox-free because it is the same DB) and for enqueuing Hangfire jobs **after commit** (`IDbContextTransaction` commit hook, or an outbox table if exactly-once is needed later).

## 5. Ubiquitous language

**Gym day**: branch-local calendar date. **Desk**: owner, manager or reception. **Minor units**: integer money (paise, cents). **Tombstone**: durable record of a privacy action, replayed after restore. **Step-up**: fresh Owner TOTP for sensitive operations. **Preview / apply**: two-phase CSV import.
