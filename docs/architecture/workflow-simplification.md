# Desk workflow simplification

Status: review done 2026-12-22. The changes marked **built** are in the web app. **Proposed** changes need more work but no policy decision. **Open question** items change a business policy, so they wait for an owner's decision and are not in code.

Scope: the six flows the front desk runs most (Enroll and pay, renew, freeze, collect payment, check-in and counter sale), plus the member profile and member lists in §7. Steps are counted as screens or panels the desk has to pass through, plus the clicks that commit something. Typing in fields is not counted.

Related: the UPI payment QR and the printable invoice, below, came in the same change.

## What changed across all payment screens

- **Pay now (built 2026-12-23).** Every payment form starts on Pay now (other methods are under "Paid another way"): a QR
  code or link, any payment method, and the payment records itself. Connecting Razorpay and adding the UPI ID
  both happen in the payment form. Design, rules and open decisions: `payments-and-integrations.md`.
- **UPI QR (built).** Every place that collects money shows a UPI QR for the exact amount due while the method is UPI. These are invoice detail, member detail Pay now, Enroll and pay's Payment step, the join payment screen and the counter.
  - The QR encodes `upi://pay?pa=<VPA>&pn=<payee>&am=<rupees>&cu=INR&tn=<invoice number>`.
  - It is drawn in the browser (`uqr`, MIT).
  - Scanning records nothing. Staff still confirm the payment with method UPI, as before.
  - With no UPI ID set, owners type it right there and other roles see "ask an owner".
  - The QR is for INR only.
- **Branch invoice profile (built).** Settings › Branch & policies has a new "Invoices & UPI payments" section for owners: address on invoices, UPI ID, and payee name. It is stored on `forge.branches` (migration `20261222100000_branch_invoice_profile.sql`). It is written by `PATCH /settings` (the UPI ID and payee name need the owner's password) and read by everyone through `GET /branches`. The BFF and .NET give the same answers.
- **Printable invoice (built).** Invoice detail is now one invoice document, which prints cleanly on A4. It shows:
  - branch name and address, invoice number and status, member, issue and due dates in the branch time zone;
  - the line table with quantity, unit price and amount;
  - the membership discount, if any;
  - total, paid and outstanding;
  - payment history;
  - the UPI QR while money is outstanding.

  `GET /invoices/{id}` now returns `discount` and `payments`.

## 1. Enroll and pay

Screen: `/members/new` (`enroll-pay-flow.tsx`; design in `member-onboarding.md`).

**Current steps (4):** Member → Plan → Payment → Done.

- **Built (2026-12-23):** Review merged into Payment. A summary stays beside Plan and Payment, and the Payment step's
  Save stores the member, membership, invoice and payment in one go.
- **Built:** the Payment step shows the UPI QR for the amount being collected. Its note is the plan name, because the
  invoice number does not exist until Save.
- **Built (2026-12-24):** the Plan step starts on the last plan enrolled at this branch on this device.

## 2. Renew

Screens: member detail "Quick renew" (server and demo), and the Renewals worklist.

**Current steps (4 to 5):**

1. Open the member.
2. Pick the plan; management can add a discount and reason.
3. Click Renew membership.
4. Read the message "Created invoice … (status: open)".
5. Click Pay now: the box opens with the outstanding balance.
6. Choose the method and confirm.

**Proposed:**

- **Built:** after a renewal that raises a non-zero invoice, Pay now opens by itself with the new invoice's amount and UPI selected. The UPI QR shows straight away. The message says the invoice is open and can be paid now or later. This removes a click and a "what next?" moment.
- **Open question:** should renewing require payment first (no renewal without money)? Today renewal and payment are separate, and an unpaid renewal leaves an open invoice. Changing that is a policy decision.

## 3. Freeze

Screen: member detail → Freeze.

**Current steps (3):** open the member, click Freeze, then fill in the start date (today), the planned resume date (today + 7) and the required reason, and Confirm freeze.

**Proposed:**

- **Built:** the default start date is the branch's own day (`dayInZone()` with the branch time zone, finding F-33). It used to be the UTC date, which in India is yesterday until 05:30.
- **Built (2026-12-24):** quick resume presets (1 week, 2 weeks, 1 month) next to the date; the limits stay `maxFreezeDays` in policies. A freeze planned for later is shown on the profile and can be called off.
- **Open question:** should a reason stay required for every freeze? Today it is required. Making it optional is a policy change.
- **Open question:** may reception freeze, or only management? This is unchanged and needs an owner's call if it should differ.

## 4. Collect payment

Screens: invoice detail Pay now, member detail Pay now, and the join payment screen (`/enroll/payment`).

**Current steps (3):** open the invoice or member, click Pay now (amount pre-filled with the outstanding balance, method UPI), and Confirm payment.

**Proposed:**

- **Built:** invoice detail uses one shared payment form.
  - The outstanding amount and UPI are preselected.
  - The UPI QR follows the amount as it is typed.
  - The primary button says what it records ("Record UPI payment").
  - Amount parsing is exact: integer paise from the typed text, no float rounding.
  - Errors show inside the form.
- **Built:** member detail and the join payment screen show the UPI QR when the method is UPI.
- **Built (§7):** after a payment on member detail, the panel links to the invoice, which is the printable receipt with its payment history, and to the payment. The browser-made receipt card is gone from the profile.
- **Open question:** should a UPI payment require the UTR or reference? Today it is optional for every method. Requiring it would help reconciliation, but it is a policy.

## 5. Check-in

Screen: Attendance → Member check-in.

**Current steps (3):**

1. Search for the member.
2. Pick them from the list.
3. Click Confirm check-in. If the membership is not active, an owner or manager gives a reason and clicks Record override check-in.

With dues outstanding, a warning shows but check-in is still allowed.

**Proposed:**

- **Built:** the unpaid-balance warning now has a **Collect payment** link to the join payment screen for that member, which shows the open invoices and the UPI QR. Before, the desk had to leave check-in, find the member and open Pay now.
- **Built (2026-12-24):** a full member code or phone number that matches exactly one member selects them. This saves one click for barcode or keypad entry.
- **Open question:** should dues above a threshold block check-in? Today dues only warn. Blocking is a policy.

## 6. Counter sale

Screen: Billing → Counter.

**Current steps (5):**

1. Pick the member.
2. Set quantities.
3. Click Raise invoice.
4. Click the "Take payment" link, which leaves the counter for the invoice page.
5. Click Pay now and confirm.

**Proposed:**

- **Built:** after Raise invoice, the counter shows the payment form inline for that invoice, with the amount pre-filled, UPI selected and the UPI QR. Recording the payment allocates it to the sale's invoice. "Open invoice" stays as a link. This is 3 steps instead of 5, and the desk never leaves the counter.
- **Built (2026-12-24):** the counter, its prices and the cash desk work in demo mode too.
- **Open question:** should a counter sale be paid on the spot (no invoice left open)? Today an unpaid sale leaves an open invoice. Requiring payment is a policy.

## 7. Member profile and member lists

Screens: member detail (`/members/view?id=`, server and demo views), the Members list Quick view drawer, and the join payment screen (`/enroll/payment`).

Compared with the other detail pages (lead, payment, class): those open with a `PageHeader`, a row of key facts, and cards that each do one job, with destructive actions behind a `ConfirmDialog`. The member profile did not follow that pattern:

- one Membership card held about ten controls: Freeze, Resume, a red Cancel next to Freeze, Quick renew with discount, auto-renew, change plan, suspension, and the owner's delete/anonymise panel with password and authenticator fields;
- the facts the desk looks for first (plan, days left, dues, last visit, trainer) were in small type in three places;
- Pay now was a fourth copy of the payment form, with float amount maths. After paying it drew a third invoice layout with a receipt number made up in the browser (`RCPT-` + the last six id characters), which matches nothing in the ledger;
- ₹0 outstanding was shown in the danger colour; trainer history showed raw ISO dates and check-ins showed raw source codes (`desk`);
- the Quick view offered **Enroll** to every member, including ones with a current plan, and nothing for dues;
- `member-detail/server-view.tsx` was 1,383 lines, against the ~800-line limit.

**Built:**

- **At a glance row.** The profile opens with four summary tiles: Membership (plan, status and days left), Balance due (danger only when above zero), Last visit, and Trainer. Server and demo show the same row.
- **One payment form.** Pay now uses the shared payment form (`CollectPaymentForm` in billing): exact integer paise, the UPI QR, errors inside the form. After a payment the profile shows what the ledger recorded and links to the invoice, which is the printable invoice with its payment history, and to the payment. The made-up receipt card is gone from the profile.
- **Membership card does membership.** Plan name, dates and days left lead the card. Renew and Freeze or Resume are the main actions. Cancel moved to a quiet text action at the foot of the card, still behind its confirmation.
- **Danger zone.** The owner's permanent delete and anonymise moved into their own card at the end of the page, closed until opened. Suspension stays with the membership controls.
- **Readable history.** Trainer history uses formatted dates; check-in sources use readable labels.
- **State-aware Quick view.** The drawer offers **Collect payment** when there are dues, **Enroll** only when the member has no current plan, and always **Open full profile**.
- **Collect payment screen.** The Record payment, Pay later and Back to profile buttons sit at the foot of the payment form, not inside the Open invoices card.
- **Smaller files.** The profile is split into the view, the summary row, the payment panel, the edit form, the side cards, and the danger zone, each under 800 lines.

**Built (2026-12-24):**

- **Auto-renew state.** The profile read returns `autoRenew`, so the card has one switch showing the current state.
- **Enroll and pay "Invoice and receipt".** The Done step opens the invoice page itself.
- **Demo Edit profile.** The demo profile can be edited, with the server's rules.
- **Left the gym, and Move to another branch** (Owners). See `../audit/WORKFLOWS.md`, WF-04 and WF-15.

**Decided (owner, 2026-12-24):**

- Only Owners and Managers may cancel a membership. This was already enforced: `management` access in both backends and the contract, and the button is hidden from other roles.
- Cancelling requires a typed reason (up to 300 characters). Both backends refuse a missing one and store it on the `membership.cancel` audit event; the profile's confirmation asks for it. **Change plan**, which also ends the current membership, does not ask.

## Open questions (need an owner's decision)

1. **GST/tax.** There is no tax logic. Invoices show no GSTIN, HSN/SAC codes or tax split, and the new invoice layout adds none. Does the business need GST invoices: registration number, CGST/SGST/IGST lines, and whether prices are tax-inclusive or exclusive? If so, that is a billing-rules change across both backends and the ledger.
2. **Invoice legal text.** Should invoices carry terms, a footer, or a signature line? Nothing has been added.
3. **UPI confirmation.** Closed 2026-12-23: Pay now confirms itself through Razorpay. The gym's own UPI QR still does not.
4. **Demo UPI ID.** The demo branch has no UPI ID by default, so a scannable demo QR never pays a real stranger's account. Demo users can enter one in Settings.
5. **Renewal or counter sale without payment**, **6. freeze reason and role**, **7. required UTR for UPI** and **8. dues blocking check-in**: today's behaviour is kept (2026-12-24, on the owner's instruction to decide). Any of them can still be changed.
6. **Cancellation.** Decided: Owner and Manager only, with a required reason. See §7.
