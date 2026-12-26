# Payments and integrations

Status: Pay now is **built** in both backends (2026-12-23), at the owner's request. It has been tested against a
pretend Razorpay only, never a real account. It needs migration `20261223090000_online_payments.sql`, which must be
applied **before** the new code is deployed: `GET /branches` and `GET /invoices/{id}` read the new columns and table.

## 1. What was wrong

Forge could listen to Razorpay but not ask it for anything. Settings took only a webhook secret, so there was no key to
start a payment with and no Pay now. The desk's "UPI QR" was a picture of the gym's UPI ID: the money went to the gym's
bank, and staff had to look at the member's phone and type the payment in. Without a UPI ID the desk was sent to
Settings in the middle of a sale.

## 2. Pay now

| Step | What happens |
|---|---|
| Connect, once | An owner types the Razorpay Key ID and Key Secret in the payment form itself (or Payments & invoices › Pay now setup) and confirms with their password. Forge tries the keys with Razorpay before saving them |
| Pay now | Forge makes a Razorpay **payment link** for the invoice and shows it as a QR code, with "Open payment page" and "Copy link" |
| The member pays | On Razorpay's own page: UPI, card, net banking or wallet. No card data reaches Forge |
| Confirmed | The screen asks every 4 seconds and moves on by itself. The webhook records it too, when nobody is looking |
| Taken another way | "Take it another way" stops the link first, so the member cannot pay twice |

Members can also pay their own invoices this way in the member portal: see "Members paying their own dues" below.

It works in Enroll and pay, on an invoice, on a member's profile, on Collect payment and at the counter. All of them use
one form (`collect-payment-form.tsx`) and one panel (`online-payment-panel.tsx`). Pay now is always the first
choice. The gym's own UPI QR, cash, card machine and bank transfer stay under "Paid another way" and none of them is chosen
for the desk (`payment-method-picker.tsx`, 2026-12-25). An invoice shows the gym's QR only once a UPI ID is saved. The demo
simulates Pay now.

One operation was added, `POST /invoices/{id}/online-payment`: `{amountMinor}` starts, `{requestId}` checks,
`{requestId, cancel: true}` stops. Starting is safe to repeat, so it takes no `Idempotency-Key`.

### Rules that protect the money

- **One waiting request per invoice** (unique index). A new amount closes the old link before a new one is made.
- **Recorded once per Razorpay payment id.** The webhook and the screen share one settlement (`settleCapture`,
  `CaptureSettlement` in .NET) under a lock on the payment id and then on the invoice.
- **The server never trusts the browser.** Paid means Razorpay's API or a signed webhook said so.
- **Money that no longer fits** (the invoice was paid or voided meanwhile) is not forced into the ledger. The request
  becomes `review`, the desk is told not to take the money again, and it shows in the owner's alerts.
- **Recording a payment or voiding the invoice stops a waiting link** for more than is still due.
- A link lasts 24 hours. The desk's screen stops asking after 15 minutes, so an unattended screen does not keep a
  session alive; "Check now" starts it again.

### Security

- The Key Secret is encrypted (AES-256-GCM, its own purpose `provider:{branch}:payment:api`) and never sent back.
  Changing keys needs an owner, their password, and is audited. The host is fixed in code, so there is no SSRF.
- No name, phone or email is sent to Razorpay: only the amount, the invoice number and Forge's ids.
- No Razorpay script runs in Forge's pages, so the content security policy is unchanged.
- Starting is limited to 10 a minute per person, and Razorpay is asked about one link at most every 3 seconds.

### Set-up for an owner

1. In Razorpay: Account & Settings › API Keys, generate a key. Paste both parts in Forge. Start with a test key.
2. In Forge, Payments & invoices › Pay now setup: press Generate for the webhook secret and copy the callback URL. In Razorpay:
   Account & Settings › Webhooks, add both and tick `payment_link.paid`, `payment.captured`, `refund.processed` and
   `refund.failed`. Without this step a payment made after the screen was closed is recorded only when somebody opens the
   invoice, and a slow refund is confirmed by the five-minute check.

### Members paying their own dues

Built 2026-12-24. In the member portal every invoice with something due has **Pay now** when Razorpay is connected in the
branch. It is the same operation, the same link, the same lock and the same settlement as at the desk.

| Rule | How |
|---|---|
| Only their own invoices | The invoice is looked up with the session's own `member_id`; any other answers "Invoice not found." Trainers stay refused |
| The server decides the amount | Always everything still due, read under the invoice's lock. An amount sent by a member is ignored |
| One link per invoice | The desk's waiting link for the full amount is shared; one for part of it is replaced |
| A member cannot stop a link | The desk may be collecting with it. Closing the panel leaves the link, which ends after 24 hours |
| Existing limits | The same start limit per person, at least 1.00, and an invoice with nothing due is refused |

Members cannot pay part of an invoice in the portal; the desk can still take part payments.

### Refunds through Razorpay

Built 2026-12-24 in both backends, tested against a pretend Razorpay only. It needs migration
`20261224180000_payment_refund_requests.sql`.

On a payment made through Razorpay, an owner chooses **Send it back through Razorpay** or **I already gave it back**. Both
use `POST /payments/{id}/refunds` with the owner's password and an `Idempotency-Key`; the first adds
`throughProvider: true` and answers `202` with the refund's state. `GET /payments/{id}` lists them (`refundRequests`).

| State | Meaning | Ledger |
|---|---|---|
| `pending` | Asked for; Razorpay has not finished, or its answer was lost | Nothing yet |
| `processed` | The money went back | One refund and its negative allocations |
| `failed` | Razorpay refused or could not send it; its own words are shown | Nothing. It is not tried again by itself |
| `review` | The money went back, but it no longer fits the ledger | Nothing. It is in the owner's alerts |

- **The refund is recorded only when Razorpay says the money went back**, by whichever comes first: its answer, the signed
  webhook, or a check every five minutes (hourly after the first hour, closed branches too). All three share one
  settlement under the payment's lock (`settleRefund`, `ProviderRefunds` in .NET), so it is written once.
- **Money is never sent twice.** Forge's request id is Razorpay's idempotency key and the refund's receipt. After a lost
  answer Forge looks the refund up before it asks again.
- **One at a time.** While one is on its way, any other refund of that payment is refused (`409 refund-in-progress`), so the
  invoice split that was checked stays right.
- Only the amount and Forge's request id go to Razorpay. The reason stays in Forge, because it may name a person.
- Opening a payment does not call Razorpay. "Check now" reads Forge again.
- A refund made in the Razorpay account itself cannot say which invoice it is for. It goes to the owner's alerts; record it
  with "I already gave it back".

## 3. All connections, honestly

There is no Integrations page since 2026-12-24: each connection is set up where it is used
([navigation-review.md](navigation-review.md) section 12).

| Connection | Really works today | Gap |
|---|---|---|
| Razorpay payments | Pay now, webhook, automatic recording, refunds | Never tried on a real account |
| UPI QR of the gym | QR for the exact amount; the UPI ID can now be typed in the payment form | Cannot confirm itself; use Pay now for that |
| Messages (SMS, WhatsApp, email) | Consent, queue, retries, signed delivery to one HTTPS address | "Twilio", "Gupshup" and "Resend" were only names: Forge sends its own format to the address, which those services do not accept. They are no longer offered. A relay is needed until a real provider is built. The live backend sends due messages every five minutes, at any time or in the branch's own hours (`/messages`) |
| Accounts for the accountant | Reports: **Accounts by month** and **Day book** (section 4) | The old accounting file was removed 2026-12-24 |
| Biometrics (TimeWatch iDMS) | Devices, mapping, punches, review queue, password re-check on changes | Not looked at again here |
| Media (Bunny Stream) | .NET only, behind a flag | Not in production |

### Before the database updates are applied

The BFF runs on a database that still lacks `20261222100000_branch_invoice_profile.sql` or
`20261223090000_online_payments.sql`: it reads their columns through `to_jsonb` and checks for `payment_requests` once.
Everything opens; only Pay now and saving the invoice address or UPI ID are refused, with a message that says why. Without
`20261224180000_payment_refund_requests.sql` only refunds through Razorpay are refused. The
.NET API has no such fallback, because it applies the migrations itself. Remove the fallback once production has them.

## 4. Accounts for the accountant

The accounting file (on the former Settings › Integrations page, "Tally / Zoho / Xero") was removed at the owner's request on 2026-12-24.
The three names only changed a label in the first column, amounts were in paise, refunds were missing, and an owner had
to switch it on first. Two reports in **Reports & exports** replace it, with no set-up and no new API operation:

| Report | One line per | Shows | Source |
|---|---|---|---|
| `monthly_accounts` (Accounts by month) | month | Received by cash, UPI, card, bank transfer, online and other; refunds, expenses, balance | Analytics rollups when `FORGE_ANALYTICS_INSIGHTS=on`, else the ledgers |
| `day_book` (Day book) | payment, refund or expense | Date, method or category, invoice numbers, reference, member code or supplier, reason, money in, money out, Forge id | Always the ledgers |

- **Why analytics does only the first.** The rollups hold daily totals and the analytics role cannot read a single
  payment (ADR 0009). That is a privacy rule worth keeping, and an accountant needs single payments, so the day book
  reads the ledgers.
- **Same answer from both sources.** A payment counts on the day it was received, a refund on the day it was recorded, an
  expense on its own date, in the branch's time zone. The BFF refuses an analytics answer whose methods do not add up to
  the total and reads the ledgers instead. The screen says "Figures as of …" when the numbers come from the rollups,
  which run every 15 minutes.
- **Downloads** are in full units (rupees) with formula characters neutralised. The older reports' CSV files keep
  amounts in minor units, because somebody may already import them.
- **Access** is Owner and Manager, like every report; the old file was Owner only. A Manager could already read the same
  payments, refunds and expenses in three other reports.
- The analytics service's monthly Excel workbook gained an **Accounts** sheet with the same columns, in rupees, with a
  totals row.
- Rows left in `provider_connectors` with category `accounting` are ignored. The table's check constraint still allows
  the value, so no migration was needed.

## 5. Open decisions

1. **Refund limits.** Any owner may send back any amount still left on a payment. A second approval above some amount is
   not built.
2. **A real message provider.** Pick one (for example Gupshup or a WhatsApp Business partner); templates need its approval.
3. **How long a link lasts** (24 hours now), and whether a UPI payment typed in by staff must have its UTR.
