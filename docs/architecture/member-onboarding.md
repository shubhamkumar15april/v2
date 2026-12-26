# Enroll and pay: one flow to add or enroll a member

Status: **built** (first version 2026-12-22; reworked 2026-12-23 at the owner's request; web only, no API or database
change). Code: `apps/web/src/modules/members/screens/join/` (`enroll-pay-flow.tsx` holds the state, `steps/` one file
per step, `enroll-pay-model.ts` the rules, `enroll-pay-save.ts` the saving) and `apps/web/src/modules/leads/screens/lead-new-screen.tsx`.
Tests: `apps/web/tests/integration/modules/members/join-flow.test.tsx`, `…/leads/lead-review-fixes.test.tsx`,
`tests/unit/modules/members/enroll-pay-model.test.ts`; e2e page objects `enroll.page.ts` and `leads.page.ts`.

## 1. Two doors

| What the desk wants | Where | Result |
|---|---|---|
| Note someone asking to join | **Enquiry**, the header button (`/leads/new`) | A lead. Name and mobile are enough. |
| Sign someone up and take money | **Enroll and pay**, the Members bar and Gym desk (`/members/new`) | A member, with plan, invoice, payment. |

The header button was "Add member". Most people who walk in are asking, not joining, so it is now **Enquiry**. The demo
has no leads, so its header button opens Enroll and pay.

> Changed again on 2026-12-25, at the owner's request: the header button is **New enquiry** (Demo Mode: Enroll and pay),
> and **Enroll and pay** is the button on the Members bar. Pay now is the first choice in the Payment step, not a button of
> its own. The note below is the state before that.
>
> Changed on 2026-12-25 with the new look: the header button is **Enroll & pay** in both modes. An enquiry starts from
> Members › Actions, the command palette or Leads.

## 2. The flow

| Step              | What it does                                                                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Member | **One search** by name or mobile number over members and open enquiries (nothing is read before two characters). Choose the person, or **Add new member**, which carries the name or number into the form ("Already a member?" matches still show as they type). |
| 2. Plan | Plan, start date, end date from the plan, trainer, management discount. A summary with the total stays beside every step. |
| 3. Payment | **Full payment**, **Part payment** or **Pay later**, and the method. **Pay online** saves the enrollment and shows Razorpay's QR code until it is paid. The summary shows paying now and still due. |
| 4. Invoice & done | Member code, dates, invoice, paid now, still due, and next actions: profile, invoice and receipt, welcome message, enroll another. |

The separate Review step is gone: the summary beside Plan and Payment shows the same facts while they are chosen.

## 3. Buttons

The same bar on every step: Back on the left; Cancel, an early Save, and the main button on the right.

| Step | Back | Cancel | Early save | Main button |
|---|---|---|---|---|
| Member | – | yes | **Save member only** | **Continue to Plan** |
| Plan | yes | yes | **Save, pay later** | **Continue to Payment** |
| Payment | yes | yes | – | **Pay now ₹…**, **Save and collect ₹…**, or **Save, pay later** |

- Continue checks the step and saves nothing. Back keeps what was entered. Done steps in the bar can be reopened.
- "Save, pay later" on Plan asks first, because it issues an invoice. Enter always presses the main button.
- "Save member only" is not offered for someone who is already a member.
- Cancel asks first when anything was entered, then returns to where the flow started. Closing the page asks too.

The enquiry form is a quick note: name, mobile, source, follow-up date and goal. Email, personal details, family member and
emergency contact are behind **Add**, and all of it moves to the member who joins.

It has **Cancel**, **Save and enroll** (goes on to Enroll and pay with that lead) and **Save enquiry**.

## 4. What saving does

- **New or existing member.** One `POST /enrollments` (member, membership and invoice in one transaction, idempotent),
  then `POST /payments` allocated to the new invoice. Without a plan it is one `POST /members`. The demo store does the
  same in one state update.
- **Lead.** `POST /leads/{id}/convert` first, then the same two calls. Nothing is converted before Save. A lead without
  an email is asked for one, because members need it, and it is saved to the lead. When the mobile number already
  belongs to a member, the desk confirms it is the same person and the lead is linked to that member.
- **Pay now.** Chosen from the start, connected or not; until Razorpay is connected the step shows how. Any other method
  is under "Paid another way", where the desk must name it. Pay now is the same save, without a payment, then `POST /invoices/{id}/online-payment`. The step stays open until the
  payment is confirmed. "Take it another way" stops the link and records cash or another method on the same invoice;
  "Finish, pay later" leaves the link open. Design: `payments-and-integrations.md`.
- **If only a part succeeds.** A failed payment leaves the enrollment saved and Done offers **Collect payment**. If a
  lead was converted but the plan failed, the message says so; saving again adds the plan and creates no second member.

## 5. Addresses

- `/members/new?memberId=…` starts at Plan with that member (profile, re-enrollment); Back shows who was chosen.
- `/members/new?leadId=…` starts with that lead chosen (lead page, "Save and enroll").
- Old links still work: `/enroll`, `/enroll/plan` → `/members/new`; `/members/new?kind=lead` → `/leads/new`;
  `/members/inactive?tab=…` and `/members?tab=inactive&group=…` → `/members?status=…`.
- `/enroll/payment`, `/enroll/invoice`, `/enroll/notify` and `/enroll/done` remain pages of their own.

## 6. Decisions

- **Save together, at the end** (2026-12-22): never step by step. The early saves (2026-12-23) are complete results of
  their own: a member without a plan, or an enrollment with the fee due.
- **Pay later** is open to every role that can add members (owner, manager, reception). There is no separate
  permission and no branch setting.
- **One place converts leads** (2026-12-23): the lead page links here instead of converting on its own, so a cancelled
  enrollment no longer leaves a member without a plan.
- Unchanged by the reworked flow itself: the API contract, both backends, the database, discount rules (WF-22) and duplicate-phone rules.

## 7. More details (2026-12-24, owner's request)

Enroll and pay and New enquiry ask for these optional details in titled sections: **Personal details** (date of birth, gender, home address),
**Family member** (full name, relationship), **Emergency contact** (full name, phone number, relationship) and the
**fitness goal**. The profile shows them in the same groups, with "Not given" where one is missing. They can be corrected later on the
member's or the enquiry's page with Edit mode on.

- Everything is optional. The forms ask for an emergency contact's name and number together; the date of birth must be in the past.
- Stored as one `details` JSON object on `forge.members` and `forge.leads` (migration `20261224090000_person_details.sql`):
  nothing filters or sorts by these fields. Left out of a write means unchanged; given, it replaces all of them.
- Converting an enquiry copies them to the new member. Linking it to an existing member leaves that member's alone. Moving
  to another branch carries them, the member's export includes them and erasing the member clears them.
- **Trainers get `null`**, the same rule as phone, email and notes.
- Before the migration is applied, records save as before and only a filled-in detail is refused, with a message saying why.
- **Not included:** blood group and medical conditions (health data is encrypted and has its own access rule, `security.md` §6),
  and these columns in the CSV import.
