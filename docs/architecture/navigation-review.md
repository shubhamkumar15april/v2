# Navigation structure review

Status: **applied** (2026-12-22): all six decisions in §7 were taken as proposed; §8 records what changed. It was written as a proposal (2026-12-22). It reviews the navigation as built in Round 16
(`docs/architecture/navigation.md`, `apps/web/src/shared/navigation/nav-config.ts`) and recommends a clearer
organization. Nothing here adds a page or a feature: every item below exists today. Routes, permissions and saved
preferences stay as they are.

Method: every primary item, secondary entry, Settings section and header action was checked against its screen, its
route permission (`ROUTE_ROLES`) and the tables behind it. There is no usage telemetry in the app, so "frequency" below
is reasoned from role access and the daily desk workflow. It is not measured.

## 1. What each role sees today

Computed from `PRIMARY_NAV` and `ROUTE_ROLES`; ° = server mode only.

| Role      | Items | Operations                             | Revenue                                                   | Insights            | Training & Floor                                                       | Administration                                  |
| --------- | ----- | -------------------------------------- | --------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------- | ----------------------------------------------- |
| Owner     | 21    | Gym desk, Members, Attendance, Classes | Payments & invoices, Plans, Renewals, Expenses°, Counter° | Analytics, Reports° | Trainers, Inventory°, Equipment°, Complaints°, Shifts°, Announcements° | Staff°, Audit log°, Retention°, Reconciliation° |
| Manager   | 18    | same                                   | same                                                      | same                | same                                                                   | Staff°                                          |
| Reception | 13    | same                                   | Payments & invoices, Plans, Renewals, Counter°            | none                | Trainers, Inventory°, Complaints°, Shifts°, Announcements°             | none                                            |
| Trainer   | 8     | Portal°, Members, Classes              | none                                                      | none                | Workouts°, Assessments°, Equipment°, Shifts°, Announcements°           | none                                            |
| Member    | 5     | Portal°, Classes                       | none                                                      | none                | Workouts°, Assessments°, Announcements°                                | none                                            |

Two things stand out:

- **"Training & Floor" has no training in it for the people who run the gym.** Owners, managers and reception can't
  open Workouts or Assessments (both are `selfService`: trainer and member only). What is left is a catch-all:
  trainer directory, stock, equipment, complaints, staff roster and notices.
- **Members see staff group names.** A member's sidebar shows "Operations: Portal, Classes" and "Training & Floor:
  Workouts, Assessments, Announcements".

## 2. The ten questions

| Question                                               | Verdict | Why                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Are all modules grouped logically?                     | Partly  | Operations and Insights are coherent. "Revenue" holds a cost (Expenses) and a catalogue (Plans). "Training & Floor" is a catch-all (above). Renewals, a daily member follow-up queue, sits in Revenue, away from Members and Inactive members.                                                                                                                                                                                      |
| Does each module have a clear ownership domain?        | Mostly  | Since Round 16 every route has one owner (tested). Overlaps remain _between pages_: renewal work in four places, unpaid balances in three, account security in two URLs, and Settings › Team & compliance repeats five sidebar destinations (§4.2).                                                                                                                                                                                 |
| Are labels understandable to nontechnical employees?   | Mostly  | Unclear or overloaded labels: **Retention** (gym staff read "member retention"; it is health-data retention); **Counter** (bare; the page says "Cash desk and product sales"); **Plans** (membership plans, next to "Workout plans"); **account** (five different meanings); **Locations** (it manages _branches_); "Overview directory".                                                                                           |
| Are related operations unnecessarily separated?        | Yes     | Counter sells Inventory stock (Revenue vs Training & Floor). Renewals vs Inactive members (Revenue vs Members). Biometric setup, check-in and door-access problems are in three places with no link between them. Health-data privacy is split across Retention, Assessments consent and Member issues.                                                                                                                             |
| Are unrelated operations grouped together?             | Yes     | Training & Floor (people, stock, equipment, complaints, notices). Revenue (income, costs, price list). Settings "Workspace" mixes per-branch settings with all-branch management.                                                                                                                                                                                                                                                   |
| Should some sections be renamed?                       | Yes     | Group names: Revenue, Training & Floor. Items: Retention, Counter, Plans, Staff, Locations, Member account. Details in §5.                                                                                                                                                                                                                                                                                                          |
| Are there duplicated business responsibilities?        | Yes     | Add member (two URLs, one form; the header "Add Member" opens enrolment). Account & security (`/settings/account` and `/my-account` render the same panels). Renewal follow-up (Renewals, Inactive › Expired, owner alert, member profile). Settings › Team & compliance (links only).                                                                                                                                              |
| Is the ordering optimized for frequent usage?          | No      | Revenue lists Plans (set up rarely) second and Counter (used all day) last. Check-in, the desk's most repeated task (it is on the phone bar), comes after Members. Portal, the members' and trainers' home, sits second in a staff group.                                                                                                                                                                                           |
| Are administration-related modules organized properly? | Partly  | Administration is in three places: the sidebar group (Staff, Audit log, Retention, Reconciliation), Settings › Workspace (branch, branches, integrations) and Settings › Team & compliance (a copy of the sidebar group plus Import). There is no stated rule for what goes where.                                                                                                                                                  |
| Does the structure scale to multiple branches?         | Mostly  | Data is branch-scoped and the header switcher is one click. But Settings doesn't say which settings are per branch (Branch & policies, Integrations: `provider_connectors.branch_id`) and which span branches (branches, staff logins: `users` + `user_branches`). "Locations" and "branch" are used for the same thing. There is no all-branches view; that would be new functionality, so it is an open question, not a proposal. |

## 3. Item-by-item evaluation

Issue codes: **O** incorrect group ownership · **D** duplicated destination · **T** inconsistent terminology ·
**N** unnecessary depth · **A** action presented as a page · **E** belongs in another group · **C** context-dependent ·
**R** missing relationship.

### 3.1 Primary sidebar

| Item (route)                             | Now              | Who                     | Issues  | Assessment and recommendation                                                                                                                                                                                     |
| ---------------------------------------- | ---------------- | ----------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gym desk (`/overview`)                   | Operations       | desk                    | none    | Keep, first. Forge term, matches "Gym desk layout".                                                                                                                                                               |
| Portal (`/portal`)                       | Operations       | trainer, member         | E       | The self-service home, not a desk tool. Move to a **Training** group with Workouts and Assessments (same `portal` module, same audience).                                                                         |
| Members (`/members`)                     | Operations       | staff                   | none    | Keep. Owns `/members`, `/enroll`, `/leads`.                                                                                                                                                                       |
| Attendance (`/attendance`)               | Operations       | desk                    | T       | Keep the name (the page, the API and reports use it). Place it **before Members**: check-in is the most repeated desk task. The phone label "Check-in" is fine.                                                   |
| Classes (`/classes`)                     | Operations       | everyone                | none    | Keep in the desk group.                                                                                                                                                                                           |
| Payments & invoices (`/billing`)         | Revenue          | desk                    | none    | Keep, first in its group.                                                                                                                                                                                         |
| Plans (`/plans`)                         | Revenue          | desk                    | T       | Rename **Membership plans** (the page title already is). "Plans" is ambiguous beside "Workout plans". Move below Counter: it is set up rarely.                                                                    |
| Renewals (`/renewals`)                   | Revenue          | desk                    | E, R, D | A daily follow-up queue of members (±14-day window), opened from the Gym desk owner alert. Move to the desk group **next to Members**. Link it with Inactive members › Expired, which overlaps inside the window. |
| Expenses (`/expenses`)                   | Revenue          | management              | O, T    | A cost, not revenue. Keep it in the money group but rename the group (§5).                                                                                                                                        |
| Counter (`/counter`)                     | Revenue          | desk                    | T, R    | Rename **Counter sales**. Move up: it is used all day. It sells Inventory stock and has its own cash sessions (`cash_sessions`), so put Inventory next to it.                                                     |
| Analytics (`/insights`)                  | Insights         | management              | none    | Keep.                                                                                                                                                                                                             |
| Reports (`/reports`)                     | Insights         | management              | T       | Rename **Reports & exports** (the page title). It says what the page is for: CSV exports.                                                                                                                         |
| Trainers (`/trainers`)                   | Training & Floor | desk                    | R       | The trainer directory (per branch). A trainer's login is a separate Staff account (`users.trainer_id`). Keep it in the people group.                                                                              |
| Workouts (`/workouts`)                   | Training & Floor | trainer, member         | E       | Move to **Training** (with Portal and Assessments).                                                                                                                                                               |
| Assessments (`/assessments`)             | Training & Floor | trainer, member         | E, R    | Move to **Training**. Consent links it to Health retention.                                                                                                                                                       |
| Inventory (`/inventory`)                 | Training & Floor | desk                    | E, R    | Stock that Counter sells and Reconciliation checks. Move to the money group, under Counter sales.                                                                                                                 |
| Equipment (`/assets`)                    | Training & Floor | owner, manager, trainer | none    | Facility upkeep. Stays in the floor group.                                                                                                                                                                        |
| Complaints (`/complaints`)               | Training & Floor | desk                    | E       | Member service handled at the desk. Move to the desk group, last.                                                                                                                                                 |
| Shifts (`/shifts`)                       | Training & Floor | staff                   | T       | The staff roster. Stays in the people group. Its subtitle says "Staff roster", which collides with "Staff" (logins); see §5.                                                                                      |
| Announcements (`/announcements`)         | Training & Floor | everyone                | none    | Notices to members or staff. Stays in the people group.                                                                                                                                                           |
| Staff (`/accounts`)                      | Administration   | management              | T, D    | Logins, roles, branch access, sign-out. Rename **Staff accounts** (the Locations page already links it by that name). Also reachable from Settings › Team & compliance.                                           |
| Audit log (`/audit`)                     | Administration   | owner                   | D       | Keep. Also in Settings › Team & compliance.                                                                                                                                                                       |
| Retention (`/retention`)                 | Administration   | owner                   | T, D, R | Rename **Health data & privacy** (page: "Health retention & privacy"). In a gym, "retention" means keeping members, which is what Inactive › Not visiting is about. Also in Team & compliance.                    |
| Reconciliation (`/admin/reconciliation`) | Administration   | owner                   | D       | Keep the term: owners and accountants use it, and the page explains it ("Nightly checks that payments, invoices and stock add up"). Also in Team & compliance.                                                    |
| Settings (gear, `/settings`)             | header           | everyone                | none    | Keep in the header.                                                                                                                                                                                               |

### 3.2 Members menu

| Entry                           | Issues  | Assessment and recommendation                                                                                                                                                                                                                          |
| ------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Directory                       | none    | Keep.                                                                                                                                                                                                                                                  |
| Inactive members                | D, R    | Tabs Expired, Frozen, No plan, Not visiting. "Expired" overlaps Renewals inside its window. Keep both: Renewals is the daily queue, Inactive is the longer list. Link them, and say so in their subtitles.                                             |
| Leads                           | none    | Keep (a lead becomes a member through Add member and Enroll).                                                                                                                                                                                          |
| Member account (`?tab=account`) | T, C, D | One member's balance and collection, after you pick the member. "Account" also means a login four other times. Rename **Member balance**. The member profile also records payments, so this is a second place to collect. Keep it as a lookup tool.    |
| Member issues (`?tab=issues`)   | C, R    | A cross-module exceptions queue: unpaid balances (billing), door-access failures (biometrics), deletion requests (privacy). Rename **Needs attention**, or keep "Member issues". The Gym desk owner alerts repeat the overdue-invoice part.            |
| Add member (`?tab=add`)         | D, A    | Same form (`MemberAddWorkspace`) as the `/members/new` page, which the Gym desk, Leads ("Add lead"), Analytics and the join flow already link. Point this entry at **`/members/new`**, so one action has one URL; the tab keeps working for old links. |
| Enroll & collect (`/enroll`)    | T       | Keep. The header button opens this flow by default (`primaryAddRoute`) but is labelled "+ Add Member": its label should follow its target ("Enroll member" or "Add member").                                                                           |
| Import CSV (`/members/import`)  | D       | Keep here (Round 16 decision). Remove the copy in Settings › Team & compliance.                                                                                                                                                                        |

### 3.3 Attendance menu

Occupancy, Check-in and Activity log are in-page sections (C, by design). One relationship is missing (R): the
Check-in card says "Biometric device not connected", but nothing leads to Settings › Integrations, where devices
are set up. A link would fix that.

### 3.4 Settings menu

| Section            | Scope                     | Issues | Assessment and recommendation                                                                                                                                                                                                                                                                                         |
| ------------------ | ------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview directory | none                      | T      | Rename **All settings**.                                                                                                                                                                                                                                                                                              |
| Branch & policies  | this branch               | none   | Keep.                                                                                                                                                                                                                                                                                                                 |
| Locations          | all branches              | T      | It switches and creates **branches**. Rename **Branches**. The header switcher is the everyday way to change branch; this page is for managing them.                                                                                                                                                                  |
| Integrations       | this branch               | R      | Keep. Connectors are per branch (`provider_connectors.branch_id`); the menu should say so (§5).                                                                                                                                                                                                                       |
| Team & compliance  | none                      | D, N   | Its only content is five links: Staff, Import CSV, Audit log, Retention, Reconciliation. Each is already one click away in the sidebar or the Members menu, so this is a second level of depth to reach them. Remove it from the menu; keep `/settings/team` working (redirect to Staff accounts or to All settings). |
| Gym desk layout    | personal (branch default) | none   | Keep.                                                                                                                                                                                                                                                                                                                 |
| Appearance & menu  | personal                  | none   | Keep.                                                                                                                                                                                                                                                                                                                 |
| Account & security | personal                  | D      | Same panels as `/my-account` (`AccountSecurityPanels`). Keep both URLs: `/my-account` is where a forced password change lands. Make the account menu's single entry point here, and mark `/my-account` as the forced-change page in the doc.                                                                          |

## 4. Findings by category

### 4.1 Incorrect group ownership and items in the wrong group

- Portal, Workouts and Assessments are the self-service set (`portal` module, trainer and member) but are spread over
  Operations and Training & Floor.
- Renewals (member follow-up) is under Revenue; Inventory (stock for sale) is under Training & Floor; Complaints (desk
  member service) is under Training & Floor.

### 4.2 Duplicated destinations and responsibilities

| Responsibility        | Where it appears                                                                          | Recommendation                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Add a member          | `/members/new`, `/members?tab=add`, header "+ Add Member" (opens `/enroll` by default)    | One URL (`/members/new`); header label follows its target.                                     |
| Account security      | `/settings/account`, `/my-account`                                                        | Keep both URLs (forced change); one entry point in menus.                                      |
| Admin shortcuts       | Sidebar Administration + Settings › Team & compliance                                     | Drop the Settings copy.                                                                        |
| Renewal follow-up     | Renewals, Inactive › Expired, Gym desk owner alert, member profile `#renew`               | Renewals is the queue; the others link to it. Put Renewals beside Members.                     |
| Unpaid balances       | Payments & invoices, Member issues › Unpaid balances, Gym desk owner alert                | Keep (different entry points); name the relationship in subtitles.                             |
| A trainer as a person | Trainers (directory, per branch) and Staff accounts (login), linked by `users.trainer_id` | Keep both (different records); place Staff accounts' link on the trainer page later if wanted. |

### 4.3 Inconsistent terminology

- **account**: Member account (balance), My account, Account & security, Staff (route `/accounts`), Account menu.
- **plans**: Plans (membership) and Workout plans.
- **retention**: health-data retention vs member retention.
- **branch / location**: Branch & policies, Locations, "Gym locations & branches", header branch switcher.
- **staff / team**: Staff, Team & compliance, "Staff roster" (Shifts), "Staff accounts".
- **log**: Attendance "Activity log" vs "Audit log" (fine, but don't add a third).
- Casing: "+ Add Member", Settings page titles in title case with a "Settings" suffix ("Branch & Policies
  Settings"), while the menus are in sentence case.

### 4.4 Unnecessary depth

- Settings › Team & compliance: two clicks to reach pages that are one click away.
- Settings › Locations to change branch, when the header switcher does it in one (keep the page for managing
  branches).

### 4.5 Actions presented as pages, and context-dependent destinations

- The Add member _tab_ inside the Members page; the Team & compliance _page_ of links.
- Member balance and Needs attention depend on a member: they belong under Members and carry `memberId`, which they
  already do.
- Detail pages (`/members/view`, `/leads/view`, `/classes/view`, `/trainers/view`, invoice and payment views) and
  enrolment steps are correctly not in any menu; they are owned through `owns`.

### 4.6 Missing relationships between workflows

- Counter sales ↔ Inventory ↔ Reconciliation (stock).
- Renewals ↔ Inactive › Expired ↔ owner alerts ↔ member profile renew.
- Biometrics: Integrations (devices) ↔ Attendance (check-in status) ↔ Needs attention (door access).
- Health data: Health data & privacy ↔ Assessments (consent) ↔ Needs attention (deletion requests).
- People: Trainers ↔ Staff accounts ↔ Shifts.

## 5. Proposed hierarchy

Group names in the config are also preference keys (saved collapsed groups, `ROLE_PRESETS`). The proposal keeps the
five keys and changes only the labels shown, so saved preferences keep working. It adds one key, `Training`, for the
self-service set. That requires the config to separate a group's `key` from its `label`.

### 5.1 Staff sidebar (owner, manager, reception; trainers see their subset)

```
Front desk            (key: Operations; always open)
  Gym desk
  Attendance          (phone: Check-in)
  Members             ▸ Members menu
  Renewals            ← from Revenue
  Classes
  Complaints          ← from Training & Floor

Finance               (key: Revenue)
  Payments & invoices
  Counter sales       ← renamed, moved up
  Inventory           ← from Training & Floor
  Membership plans    ← renamed
  Expenses

Team & floor          (key: Training & Floor)
  Trainers
  Shifts
  Announcements
  Equipment

Training              (new key; trainer and member only)
  Portal              ← from Operations
  Workouts
  Assessments

Insights
  Analytics
  Reports & exports   ← renamed

Administration        (owner, manager)
  Staff accounts      ← renamed
  Audit log
  Health data & privacy  ← renamed from Retention
  Reconciliation
```

Resulting views:

- **Reception, 13 items**: Front desk 6 · Finance 4 (no Expenses) · Team & floor 3 (no Equipment).
- **Trainer, 8 items**: Front desk 2 (Members, Classes) · Team & floor 3 (Shifts, Announcements, Equipment) ·
  Training 3.
- **Member, 5 items**: shown **without group headings**, in this order: Portal, Classes, Workouts, Assessments,
  Announcements. That is a display rule; the items and permissions are the same.

### 5.2 Members menu

```
Members
  Directory · Inactive members · Leads · Member balance (was Member account) · Needs attention (was Member issues)
Quick actions
  Add member (→ /members/new) · Enroll & collect · Import CSV
```

### 5.3 Settings menu

```
Overview:      All settings
This branch:   Branch & policies · Integrations
All branches:  Branches (was Locations)
Personal:      Gym desk layout · Appearance & menu · Account & security
(Team & compliance removed from the menu; /settings/team keeps working.)
```

The rule this sets: **Settings is configuration** (how a branch and your workspace behave). **Administration is
oversight and access** (who can sign in, what happened, privacy, money checks).

### 5.4 Header

- "+ Add Member" → sentence case, and its label follows the configured target ("Enroll member" for `/enroll`, "Add
  member" for `/members/new`).
- Branch switcher unchanged; it remains the one-click way to change branch.

### 5.5 What stays unchanged

All routes and URLs (including old `?tab=` and `/settings/team` links), every permission in `ROUTE_ROLES`, the five
preference keys and saved pins and hidden items, Forge's own terms (Gym desk, Attendance, Payments & invoices, Enroll &
collect, Leads, Reconciliation, Audit log), the phone bar, and the look.

## 6. Cost of applying it

- `nav-config.ts`: group `key`/`label` split, the new Training group, item moves and labels. The Settings menu sections,
  plus a `/settings/team` redirect. A self-service rule in `NavLinks` (no headings for members).
- The header Add button label; the Members menu "Add member" href.
- Links between related pages (§4.6) are separate, small changes and can follow later.
- Tests: the existing navigation tests cover ownership, duplicates and permissions and will keep passing. Add one that
  no Settings entry duplicates a primary destination. The e2e page objects and `customization.spec.ts` match some of the
  labels that change.

## 7. Decisions (all six applied)

1. Group labels: Front desk · Finance · Team & floor · Training · Insights · Administration.
2. Renames: Retention → Health data & privacy; Counter → Counter sales; Plans → Membership plans; Staff → Staff
   accounts; Locations → Branches; Reports → Reports & exports; Member account → Member balance; Member issues → Needs
   attention (optional).
3. Moves: Renewals and Complaints to Front desk; Inventory to Finance; Portal into Training.
4. Remove Settings › Team & compliance from the menu.
5. Add member: one URL (`/members/new`) and a header label that follows its target.
6. Members' sidebar without group headings.

Questions this review did not answer (business or permission policy, not navigation), and where they stand:

- Should owners and managers be able to open Workouts and Assessments? **Decided 2026-12-22: no.** Health data
  (workout plans, assessments, consents) stays with the member and their trainer, as the API already enforces
  (`healthMember` in `server/features/portal.ts`). No code change; the related-page links leave Assessments out.
- Do owners with several branches need an all-branches view? **Built 2026-12-24** as the
  Compare tab of the owner's Branches page (`all-branches-view.md`).

## 8. As applied (Round 17)

- **Groups.** `NAV_GROUPS` keeps the five saved keys and adds `Training`; `NAV_GROUP_LABELS` maps each key to the
  label people read (Operations → Front desk, Revenue → Finance, Training & Floor → Team & floor). Folded groups and
  role presets saved under the old keys still apply; Team & floor still starts folded. The command palette files
  entries under the labels.
- **Order.** Front desk: Gym desk, Attendance, Members, Renewals, Classes, Complaints. Finance: Payments & invoices,
  Counter sales, Inventory, Membership plans, Expenses. Team & floor: Trainers, Shifts, Announcements, Equipment.
  Training: Portal, Workouts, Assessments (trainers and members only, so owners, managers and reception don't see this
  group). Insights: Analytics, Reports & exports. Administration: Staff accounts, Audit log, Health data & privacy,
  Reconciliation.
- **Renames** in the menus and on the pages' own headings (Counter sales, Staff accounts, Health data & privacy;
  Membership plans and Reports & exports already matched). Old names stay as palette keywords, so typing "retention",
  "counter" or "member issues" still finds the page.
- **Members** (role `member`) get one list without headings: Portal, Classes, Workouts, Assessments, Announcements
  (`FLAT_NAV_ROLES`, `FLAT_NAV_ORDER`). Trainers keep headings.
- **Settings menu**: Overview (All settings) · This branch (Branch & policies, Integrations) · All branches (Branches) ·
  Personal (Gym desk layout, Appearance & menu, Account & security). Section headings now use the menu's names. The
  expanded view at `/settings/all` is titled "All settings, expanded" so it doesn't share a name with the hub.
- **Team & compliance** is gone from the menu and the hub. `/settings/team` still exists, with the same guard, and
  forwards to Staff accounts (`/accounts`).
- **Add member**: the Members menu links to `/members/new`, which now shows the Members menu. `/members?tab=add`
  (and `?tab=add&kind=lead`) forwards there. The header button reads "Enroll member" when it opens `/enroll` (the
  default) and "Add member" when it opens `/members/new`; the Appearance setting names the two choices the same way.
- Not done in Round 17: the links between related pages in §4.6 (done in Round 18, below) and the open questions above.

## 9. Related pages (Round 18)

§4.6 is applied as `RELATED_SETS` in `nav-config.ts`: pages that are steps of one workflow in different modules.
`PageHeader` shows the other pages of the set beside Back, as "Related" links, filtered by what the viewer can
open (`relatedPages` in `nav-model.ts`, the same `ROUTE_ROLES` and demo rules as the menus).

| Set              | Pages                                                  |
| ---------------- | ------------------------------------------------------ |
| Stock            | Counter sales · Inventory · Reconciliation             |
| Renewals | Renewals · Inactive members · Messages (not repeated on Renewals, whose menu has it) |
| Door access | Attendance · Door punches · Biometric devices · Issues |
| Privacy requests | Health data & privacy · Needs attention                |
| People           | Trainers · Shifts · Staff accounts                     |

- The page is found from the route; the Members screen passes `/members?tab=issues` for Needs attention.
- Renewals already link from the Gym desk owner alerts and the member profile; those stay as they are.
- Assessments is not linked from staff pages: health data stays with the member and their trainer (decided above).
- A viewer who can open none of the other pages sees no row (for example a trainer on Shifts).

## 10. One Add member flow (Round 18)

"Add member" and "Enroll & collect" were two competing ways to add someone, and the header button could open
either. They are now one flow at `/members/new` (Member details → Membership → Payment → Review → Complete), which
saves nothing until Review. The control rules (Back, Next, Cancel) are in `navigation.md` §3.4. The flow
and its decisions are in `member-onboarding.md`.

## 11. Enquiry, Directory and Enroll and pay (2026-12-23, owner's request)

Later names win over the ones used above:

- Header button **Add member** → **Enquiry** (`/leads/new`, a page of its own instead of a mode of the member form).
- **Inactive members** left the Members menu for the Directory. Since 2026-12-24 they are a group in its status dropdown
  (`/members?status=not_active`, or one group of them); the old addresses forward there. The Renewals related set names the view (`RELATED_VIEWS` in `nav-config.ts`).
- **Member balance** → **Member accounts**; **Needs attention** → **Issues**.
- **Add member** → **Enroll and pay**, for a new member, an existing member or a lead (`member-onboarding.md`).

## 12. No Integrations page (2026-12-24, owner's request)

A list of connections says nothing about what they are for. Each one is now set up where it is used, and nothing in
Forge is called Integrations any more:

| Was on Settings › Integrations | Now |
|---|---|
| Razorpay | The payment form itself, and **Payments & invoices › Pay now setup** (`/billing/pay-now`, management) for the webhook, key changes and switching it off |
| Biometric devices | **Attendance › Biometric devices** (`/attendance/devices`, management, server only) and **Door punches** (`/attendance/punches`, desk) |
| SMS, WhatsApp and email messages | **Messages** (`/messages`, management; the gateway and the sending hours are the owner's) |
| Video library account | **Classes**, under the on-demand classes (owner, and only on a server with video support) |
| Connector status lists | Removed; each place shows its own status |

- `/settings/integrations` forwards to Settings, so an old bookmark still opens.
- The Door access related set is Attendance, Door punches, Biometric devices and Issues.
- In-page entries of a module menu (`#check-in`) lead back to the module's page when opened from another of its pages.
- No API changed. `GET /settings` still returns its `integrations` status list, which no screen reads now.

## 13. Follow-up under Attendance (2026-12-24, owner's request)

Renewals and Messages left the main sidebar for the Attendance menu, in a section called Follow-up. This replaces their
place in section 2 and the "Put Renewals beside Members" advice. Addresses and roles are unchanged. A Related link is no
longer shown for a page that is already in the menu beside it.
