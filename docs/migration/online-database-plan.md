# Online database: 14 waiting updates and a second app

Status: **plan, awaiting a decision** (2026-12-24); the owner will decide later. Making this plan only read the online
database: its update history, its structure, row counts and the member counter.

**One change since:** the three columns of `20261222100000_branch_invoice_profile` (`address`, `upi_vpa`,
`upi_payee_name`) were added online on 2026-12-24 by another session, without a row in the update history. The migration
uses `ADD COLUMN IF NOT EXISTS`, so running it later is harmless.

**A 12th update joined the list (2026-12-24):** `20261224090000_person_details` adds the extra member and enquiry details
(date of birth, gender, address, relative, emergency contact, goal). It only adds one column to two tables and was not part of the test
in section 2. Until it is applied, those fields show but saving one is refused with a clear message; everything else works.

**A 13th (2026-12-24):** `20261224160000_temporary_password_expiry` adds one column to `users` and gives the temporary passwords that
are waiting 72 more hours. It was not part of the test in section 2 either. Until it is applied, temporary passwords do not expire;
everything else works.

**A 14th (2026-12-24):** `20261224180000_payment_refund_requests` adds one table for refunds sent through Razorpay. It was not part
of the test in section 2 either. Until it is applied, sending a refund through Razorpay is refused with a clear message; everything
else works.

**What works until the updates are applied (2026-12-24):** complaints, shifts, the cash desk, product sales and sale prices,
check-out, suspensions, automatic renewal, extra member details and Pay now answer `409` with "… needs the latest database
update first" instead of an internal error (`server/api/pending-update.ts`, `server/services/table-ready.ts`); Inventory opens
without sale prices. Member pages, enrollment, check-in, booking, freezing and payments work, tested on a database that stops
at `20261209000400` (`apps/web/tests/database/waiting-for-update.test.ts`). Two things still do not: adding a member (section 2)
and applying a CSV import, which numbers from the old per-branch counter and skips rows whose code is taken.

## 1. What is there

- Forge's first 12 migrations (up to `20261209000400`) are applied, and none of their tables or functions was changed.
- After them come 8 migrations of another app (dance batches, guardians, access rules, a student app) that is not in this
  repository. They only add tables, columns, triggers and functions.
- 11 Forge migrations are missing. Four share a version number with one of the other app's:

| Version          | Forge                               | Online                     |
| ---------------- | ----------------------------------- | -------------------------- |
| `20261213000100` | `member_index_cleanup`              | `brand_and_section_access` |
| `20261215000100` | `media_videos`                      | `plan_fee_due_on_start`    |
| `20261221000100` | `cancel_membership_scoped_bookings` | `student_app`              |
| `20261222000100` | `import_codes_without_gaps`         | `student_app_menu`         |

- `anon` and `authenticated` have no grants and no `USAGE` on schema `forge`, so the missing row-level security does not
  expose these tables through the public API.

## 2. What was tested

On a throwaway PostgreSQL 17 rebuilt from the online structure (381 of 381 objects equivalent) with made-up rows:

- `supabase db push --dry-run` **refuses**: "Remote migration versions not found in local migrations directory". Do not run
  the `migration repair` it suggests: the four shared versions would still count as applied and be skipped.
- **Adding a member fails today.** The code numbers members from one shared counter (`member_sequences`, `branch_id = '*'`)
  that `20261221000400` creates. Without it the first code is `M-000001`, which is taken.
- All 11 migrations apply, in order, in one transaction. No row was lost, the other app's tables were unchanged, and its
  scheduled functions still ran.
- **Afterwards the two apps cannot both add members**, if the other app still uses Forge's original per-branch counter (the
  online database has only that one). Whichever app is behind gets a duplicate member code every time.

## 3. Options

**A. A database of its own for Forge (recommended).** Create a new Supabase project, apply all 26 migrations with the normal
command, point Forge's settings at it, then run setup. Copy the existing 30 members only if they belong to this gym.
Later updates then work normally, and neither app can break the other.

**B. Keep sharing.** Needs, in this order: a backup; the 11 migrations as one reviewed script in one transaction; one member
counter used by both apps; and an agreed way to number migrations, because the normal command keeps refusing. Every later
change in either app has to be checked against the other.

## 4. Before either option

- Confirm who owns the other app and whether anyone uses it.
- Take a backup and check that it restores.
- Nothing is applied without the owner's explicit approval.
