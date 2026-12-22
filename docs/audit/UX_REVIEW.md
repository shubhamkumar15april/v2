# Hands-on UX review (Round 14, 2026-12-22)

How it was run: a server-mode dev build (`next dev --webpack`, port 3010, its own `FORGE_NEXT_DIST_DIR`) against **local Supabase only**, with no `.env` file loaded. I walked it in the desktop app's built-in browser, first as the local e2e **Owner** (from `tests/e2e/scripts/create-test-data.mjs`), then as a **Reception** account I created on the local stack from Staff. Test data I created locally: lead and member Meera Review (M-000004), Pro Monthly, invoice INV-2026-000002 with ₹1,000 paid by UPI, one queued activation reminder. Demo mode is covered by `tests/integration/modules/members/join-flow.test.tsx`; I did not walk it in the browser.

Screens walked as Owner: Gym desk (owner alerts), the alerts bell, Leads list, Add lead, lead detail, Convert & enroll, enrollment steps 2–6 (Plan, Payment, Invoice, Message, Account), Inactive members (all four groups), Staff (create account), and Gym desk settings › Owner alerts (switched one off, checked the desk and bell, switched it back on).
Screens walked as Reception: forced password change, Gym desk, bell, Members, Inactive members, Payments & invoices, Leads, and Gym desk settings (no Owner alerts card). Reception made no `GET /alerts` calls.

## Fixed during the review

| # | What I saw | Fix |
| --- | --- | --- |
| R-1 | The Message step said "Skipped: no consent" right after queuing. The database row was `queued`. | BFF bug: `POST /integrations/reminders` returned `{status, location, body}` as a 200 body. It now returns a real 201 with `Location`, and a plain 200 `{deduplicated: true}` on a repeat. .NET already did this. FINDINGS F-27. |
| R-2 | In demo mode, ticking consent and queuing in one click was still refused for "no consent". | The demo store read consent from stale state. It now reads from a ref updated in the same click. F-28. |
| R-3 | The same invoice showed "Partially paid" on the receipt card and "Partly paid" on the badge and list. The list's red "open" badge also covered a part-paid invoice. | One label set (`invoicePaymentStatus`: Paid / Partly paid / Due / Void) is now used on the list, invoice detail, receipt card and enrollment steps. F-29. |
| R-4 | Inactive members showed "—" for every group except the open one. | All four groups load together (four reads in parallel), so every card shows a count. |

## Ranked improvements and what was done

Ranked by how often a front-desk user hits it, then by risk of a wrong action. All were acted on in a second pass the same day (F-30), except 8 (withdrawn) and 10 (a security question for the owner).

| # | Finding | Status |
| --- | --- | --- |
| 1 | Lead detail showed the raw source (`walk_in`) while the list showed "Walk In". | **Fixed.** The detail page uses the same label as the list. |
| 2 | The Gym desk tip said Enroll Member "activates a plan + creates the invoice in one step". | **Fixed.** It now describes the step-by-step enrollment. |
| 3 | The members table scrolled sideways at a 1,200 px window; actions were cut off and names wrapped. | **Fixed.** The list switches between table and cards by the width of its own column (a container query), not the window's. Beside the Members rail at 1,211 px it shows cards with every action in view. With more room it shows the table. |
| 4 | Sidebar highlighted Members on Leads, with nothing saying you were on Leads. | **Fixed.** On lead pages the sidebar shows a Leads entry under Members (marked as the current page). Leads, Add lead and lead detail have Members › Leads breadcrumbs. |
| 5 | No confirmation after Save lead. | **Fixed.** Save lead goes to `/leads?created=<lead id>` (an id, not the person's name), which shows "Lead saved. Open lead". |
| 6 | The enrollment breadcrumb said "Lead"; the plan picker cut the price off. | **Fixed.** The breadcrumb reads "Lead: <name>". The plan picker has its own full-width row, so "Pro Monthly · ₹3,000.00 / 30 days" shows in full. |
| 7 | `/alerts` was re-read on every navigation. | **Fixed.** Read once, then when the bell opens, when the window regains focus, and every 5 minutes. |
| 8 | The bell showed a count for Reception with "only shortcut links". | **Withdrawn after re-check.** The count is real: open invoices (and lead follow-ups and maintenance where the role has them), and the links in the bell lead to those items. |
| 9 | "Collection rate 17%" had no definition. | **Fixed.** Under the rate: "₹1,000.00 received of ₹6,000.00 billed". On the server view, when more payments exist than the page loaded, both cards say they are based on the payments loaded below. Before, Payments received said "All recorded payments" even when only one page was summed. |
| 10 | A forced password change signs you out, so you sign in again at once. | **Done (Round 15), owner decision 2026-12-22: stay signed in.** Every old session is still revoked (AC-028), but the browser that changed the password gets a fresh session at once; the page shows "You stay signed in here; your other sessions were signed out." |
| 11 | *(found on the re-check)* A lead saved without an email (allowed for leads) could not be converted: Convert & enroll only said "Email is required.", and the page offered no way to add one. | **Fixed.** When the lead has no email, the Convert card asks for one. It saves the email to the lead (`PATCH /leads/{id}` with `If-Match`), reloads the lead, then converts. No API change. |
| 12 | *(found on the re-check)* The lead activity timeline shows the server's raw text ("Stage: new (walk_in)"). | **Done (Round 15).** The stored text is unchanged; the timeline formats it on screen (`describeLeadActivity`): "Stage New, source Walk in", "New → Contacted", "Created a new member". |

## Open policy questions found on the walk

- Should Reception see the "Not visiting" group (attendance-based churn risk)? It does today, because `GET /attendance/inactive-members` is desk-level.
- Should the bell count anything for roles without owner alerts?
- After a forced password change, should the user stay signed in?
- The "Not visiting" default is 30 days on the screen but 14 days in the API. Which should it be?

## Re-check after the fixes (same day)

I restarted the local server with the same settings and checked as Reception, with the viewport set to 1,211×908: the members list, Add lead → "Lead saved" with the sidebar's Leads entry and breadcrumbs, a lead with no email → email asked for → converted → Plan step with "Lead: <name>" and the full plan price, and the collection rate line. Test data added locally: lead Kabir Review, converted to member M-000005 (not enrolled). The alert re-read timing is covered by Vitest, not checked in the browser.

## Clean-up after the review

The dev server was stopped by its task id both times. Next dev had added two `.next-review` entries to `apps/web/tsconfig.json`; I removed them and deleted `apps/web/.next-review`. The local accounts and data above stay in the local database only.
