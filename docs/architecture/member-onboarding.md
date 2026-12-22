# Add member: one member-creation flow

Status: **built** (2026-12-22, web only; no API or database change). Code: `apps/web/src/modules/members/screens/join/`
(`add-member-flow.tsx`, `add-member-model.ts`). Tests: `apps/web/tests/integration/modules/members/join-flow.test.tsx`,
e2e page object `tests/e2e/src/pages/enroll.page.ts`.

## 1. Why

Before this, a desk had three competing ways to add someone, each with its own save point:

- **Add member** (`/members/new`) created the profile when you pressed "Create & enroll".
- **Enroll & collect** (`/enroll`) was a second Members menu entry and the default header button. It enrolled an
  existing member over six pages (Member → Plan → Payment → Invoice → Message → Account), and saved at each one.
- A preference chose which of the two the header button opened.

A person half-way through ended up with a member and no plan, or a plan and an invoice but no payment.

## 2. The flow

One address, `/members/new`, named **Add member** everywhere: the header button, the Members menu, the Gym desk
shortcuts and onboarding.

| Step              | What it does                                                                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Member details | First name, last name, mobile, email, notes. Live duplicate check; a match offers "Enroll existing".                                                                   |
| 2. Membership     | **Enroll now** (plan, start date, end date from the plan, trainer, management discount) or **Save profile without enrollment**.                                        |
| 3. Payment        | **Collect payment** (the full total), **Record partial payment** (less than the total), or **Pay later**. Skipped, and shown as skipped, for a profile without a plan. |
| 4. Review         | Member, plan and dates, charges (price, discount, total) and the payment arrangement, each with Edit.                                                                  |
| 5. Complete       | The saved record (member code, membership dates, invoice, paid now, still due) and next actions.                                                                       |

- **Nothing is saved before Review.** Confirming there makes one call, `POST /enrollments` with `member` (the member,
  membership and invoice in one transaction, idempotent), then `POST /payments` allocated to the new invoice. A
  profile without a plan is one `POST /members`. The demo store does the same in one state update.
- If the payment fails after the enrollment is saved, Complete says so and offers **Collect payment**
  (`/enroll/payment`). Nothing is rolled back: the invoice stays due, as with Pay later.
- **Next actions** on Complete: Open member profile, Invoice and receipt, Send welcome message, or Enroll in a plan
  (profile only); and Add another member.
- **Existing members** use the same steps from Membership on: `/members/new?memberId=…` (member profile, Re-enroll on
  Inactive members, a converted lead with `&leadId=…`). The first step shows the member and can't be reopened.
- **Leads.** The details form keeps its Member / Lead switch (server mode). A lead is not a member, so it saves at once,
  as before, and the step bar is hidden.
- **Old addresses.** `/enroll` and `/enroll/plan` redirect to `/members/new`, keeping `memberId` and `leadId`. Saved
  Gym desk shortcuts that name `/enroll` are read as `/members/new`. The "Top bar add button opens" preference is gone.
- **Pages after the flow.** `/enroll/payment` (Collect payment, also the desk's dues collection), `/enroll/invoice`,
  `/enroll/notify` and `/enroll/done` (account history) stay as reloadable pages. They no longer show a step bar, and
  their buttons name where they go ("Send welcome message", "Account history"), not "Next".

## 3. Controls

| Control    | Behaviour in the flow                                                                                                                                                                                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Back       | "Back to ‹previous step›". It keeps what was entered, and is absent on the first step and after saving.                                                                                                                                                                     |
| Next       | "Next: ‹step›". It checks the step and moves on, without saving.                                                                                                                                                                                                            |
| Step bar   | Done steps can be reopened. After saving, the bar is read-only.                                                                                                                                                                                                             |
| Breadcrumb | Members › (Lead: name, or the member) › Add member / Enroll member.                                                                                                                                                                                                         |
| Cancel     | On every step before Complete. If anything was entered it asks first ("Discard …? Nothing has been saved yet."). It then returns to where the flow started: the lead, the member profile or Members. Leaving the page with unsaved steps triggers the browser's own prompt. |

## 4. Decisions (2026-12-22)

- **Save at Review.** The member, plan and invoice are saved together on confirm, not step by step.
- **Pay later** is open to every role that can add members (owner, manager, reception), as before. There is no
  separate permission and no branch setting. If gyms later want reception to collect at least part of the fee,
  that is a new policy decision.
- **Existing members use the same steps** (from Membership). There is no second enrollment flow.

## 5. Not changed

The API contract, the BFF and .NET handlers, the database, discount rules (WF-22: owner and manager only, the
server enforces them) and duplicate-phone rules (owner override with a reason). The old `apps/web/src/modules/members/screens/
member-enroll-screen.tsx` and `components/panels/enroll-receipt-panel.tsx` were already unused before this change; they
were deleted in the repository structure review (`docs/architecture/repo-structure-review.md`).
