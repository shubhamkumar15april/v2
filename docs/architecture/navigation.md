# Navigation architecture

Status: **approved and implemented** (2026-12-22). Sections 1–2 record the audit; section 3 is the structure as
built (with the decisions taken at approval); section 4 lists the tests and what is still open.

Code: `apps/web/src/shared/navigation/` (`nav-config.ts` is the only list of destinations; `nav-model.ts` holds the
rules). Add a page by adding it to the config: the sidebar, palette, mobile bar, pin list and Back labels follow.

A review of this structure is in `navigation-review.md`; its six decisions were applied in Round 17 (its §8), and the
sections below describe the result.

## 1. Audit (current state)

### 1.1 Where navigation is defined today

| #   | List                                                                         | File                                                   | Used for                                           |
| --- | ---------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------- |
| A   | `STAFF_NAV_GROUPS` (5 groups, 26 items, own `roles`)                         | `src/shared/layout/app-shell.tsx`                      | Primary sidebar, mobile drawer, pins               |
| B   | `COMMAND_DESTINATIONS` (41 items, own `roles`, own labels and categories)    | same file                                              | Command palette                                    |
| C   | Mobile bottom bar (8 hard-coded items in two sets)                           | same file, inline JSX                                  | Phones                                             |
| D   | `DEMO_SERVER_ONLY_PATHS` (18 hrefs)                                          | same file                                              | Hides server-only items in demo                    |
| E   | `isItemActive` + `isLeadsPath` + `LeadsSubItem` special cases                | same file                                              | Active state                                       |
| F   | `NAV_CUSTOMIZE_ITEMS` (23 items, own `roles` and labels)                     | `src/modules/organization/components/settings-hub.tsx` | Settings → Appearance & menu (pin/hide)            |
| G   | Members rail `groups` (12 tabs, buttons, `?tab=` + `LINKED_PAGES` redirects) | `src/modules/members/screens/members-screen.tsx`       | Members secondary sidebar                          |
| H   | Settings `railItems` + `SECTION_META`                                        | `settings-hub.tsx`                                     | Settings secondary sidebar                         |
| I   | `ROUTE_ROLES`                                                                | `src/shared/auth/route-access.ts`                      | Route guard (the real permission source in the UI) |

Six lists (A, B, C, D, F, G) repeat the same hrefs with their own labels and roles. A seventh was found during the
refactor: the account menu's Settings links in `app-shell.tsx` (own labels, own role checks). All seven now come from
the config.

### 1.2 Problems found

1. **The lists have drifted apart.**
   - Roles: F gives Trainers to `trainer`, but A and I refuse trainers on `/trainers`, so a trainer can pin a page that sends them to 403.
   - Labels: the same page is "Equipment" (A), "Equipment & maintenance" (B) and "Maintenance" (F); it is "Import members" (A), "Import members (CSV)" (B) and "Import CSV" (F and the Members header).
2. **Genuine duplicates.**
   - The Members rail has "Payments & invoices", "Attendance", "Renewals", "Plans" and "Complaints". They are not Members pages: clicking one pushes `?tab=…` and then `router.replace`s to another module. Every one of them is already in the primary sidebar.
   - "Import members" appears in primary › Administration, in the Members header ("Import CSV"), on the Settings › Team tile and in the palette. `isItemActive` has to exclude `/members/import` from Members to stop two items lighting up at once.
3. **Leads has no clear owner.**
   - It is not in the primary sidebar, but has its own entry in B and F.
   - On `/leads` an injected `LeadsSubItem` appears under Members, and Members gets `aria-current="true"` (every other item uses `"page"`).
4. **Destinations, filters and actions are mixed.**
   - The Members rail mixes destinations (Directory, Inactive, Issues) with actions (Add member, Enroll & collect) and with out-of-module jumps, all as `<button>`s: no href, so they can't be middle-clicked, copied or opened in a new tab.
   - Attendance has **two filters on one log**: the header `ViewCustomizer` (All / Desk / Manual override) and the log card's select (All / Desk / Biometric / Manual override). Both set the same state, with different options.
5. **Collapse works three different ways.**
   - Primary sidebar: persisted in preferences (`nav.sidebarCollapsed`), "Collapse sidebar" / "Expand sidebar".
   - Members and Settings rails: `useState` only (lost on reload), with their own labels.
   - Group toggles use +/−, with `aria-expanded` but no `aria-controls`.
6. **Back works inconsistently.**
   - Members keeps a private tab history in `useState` with the label "All Members"; detail pages use "Members", "Billing", "Classes", "Trainers", "Leads".
   - `PageHeader` falls back to `router.back()`, which can leave the app.
7. **Active-route detection is ad hoc.**
   - Prefix matching, plus hard-coded Members/Leads/Import exceptions.
   - The Settings rail un-highlights while a filter is typed.
   - The header gear separately treats `/settings/*` and `/my-account` as active.
8. **Mobile.** The bottom bar is hard-coded and ignores demo-only rules. Secondary rails become wrapped pill rows with no label or collapse.

### 1.3 Route inventory (52 pages)

Public/system: `/login`, `/setup`, `/403`, `/404`, `/offline`. App: every other `src/app/**/page.tsx`, listed by owner in §2.

## 2. Module ownership (one owner per route)

Every route belongs to exactly one primary item. That item is active on all of its routes, including detail pages and
flows that have no nav entry of their own.

| Primary item (group label)                                                           | Owns routes                                                                                                                                    | Permission (from `ROUTE_ROLES`)                |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Gym desk (Front desk)                                                                | `/overview`                                                                                                                                    | desk                                           |
| **Attendance** (Front desk) | `/attendance`, `/attendance/punches`, `/attendance/devices`, `/renewals`, `/messages` (management) | desk |
| **Members** (Front desk) | `/members`, `/members/view`, `/members/history`, `/members/new`, `/members/inactive`, `/members/import`, `/enroll/**`, `/leads`, `/leads/view`, `/plans` | staff (sub-routes narrower: see `ROUTE_ROLES`) |
| Classes (Front desk)                                                                 | `/classes`, `/classes/new`, `/classes/view`                                                                                                    | all (new: desk)                                |
| Complaints (Front desk)                                                              | `/complaints`                                                                                                                                  | desk                                           |
| Payments & invoices (Finance) | `/billing`, `/billing/invoices/view`, `/billing/payments/view`, `/billing/pay-now` | desk |
| Counter sales / Inventory (Finance) | `/counter`, `/inventory` | desk |
| Expenses (Finance)                                                                   | `/expenses`                                                                                                                                    | management                                     |
| Trainers (Team & floor)                                                              | `/trainers`, `/trainers/view`                                                                                                                  | desk (view: staff)                             |
| Shifts / Announcements / Equipment (Team & floor)                                    | `/shifts`, `/announcements`, `/assets`                                                                                                         | staff / all / maintenance                      |
| Portal / Workouts / Assessments (Training)                                           | `/portal`, `/workouts`, `/assessments`                                                                                                         | trainer, member                                |
| Analytics / Reports & exports (Insights)                                             | `/insights`, `/reports`                                                                                                                        | management                                     |
| Staff accounts / Branches / Audit log / Health data & privacy / Reconciliation (Administration) | `/accounts`, `/branches`, `/audit`, `/retention`, `/admin/reconciliation` | management / owner |
| **Settings** (header gear only) | `/settings`, `/settings/[section]`, `/my-account` | all (sections narrower) |

Route groups such as `(revenue)/leads` are file organisation only; they are not changed.

## 3. Structure (approved)

Decisions taken at approval: the structure as proposed; cross-module entries removed from the Members rail; Import
members only in the Members menu; **Attendance gets a rail of in-page sections** (not "no secondary sidebar").

### 3.1 One configuration

A new `src/shared/navigation/` folder (shared code, so it imports no module) holds:

- `nav-config.ts`, the **only** list of destinations. Each primary item has `id`, `label`, `href`, `icon`, `group`,
  `owns` (route prefixes), an optional `serverOnly` and an optional `secondary` menu.
  - A secondary menu has sections of kind `destinations` (pages of the module) or `actions` (things you do, such as
    add or import). There are no cross-module links (a unit test checks that every entry belongs to the same owner).
  - An entry may only narrow visibility (`roles`, `serverOnly`); it never widens what `ROUTE_ROLES` allows.
  - Filters stay inside the page; they are never navigation.
- `nav-model.ts`, pure functions:
  - `visiblePrimaryGroups` / `visibleSections(menu, basePath, audience)`: visibility comes from `canAccessRoute` (`ROUTE_ROLES`), so permissions have one
    source and no list carries its own `roles`.
  - `ownerOf(pathname)`: the longest `owns` prefix picks the primary item. `activeSecondaryId` picks the secondary
    item by path, then `?tab=`, then `#hash`, falling back to the menu's bare-path entry. This removes `isLeadsPath`, `LeadsSubItem` and the Import exception.
  - `commandEntries(audience)`: built from the config (primary items, palette actions such as New class, secondary
    destinations and actions, Settings sections), one entry per href, no in-page anchors.
  - `customizableItems(audience)`: Settings › Appearance & menu builds its pin/hide list from this, replacing F.
  - `mobileShortcuts(audience)` and `backLabelFor(href)`.
- `secondary-nav.tsx`, the **Glass Bar**: one horizontal bar under the page title, used by every module that has a menu
  (2026-12-25; it replaced the secondary sidebar, and with it the collapse state and its button):
  - Real `<Link>`s; `aria-current="page"` on exactly one item.
  - Destinations sit in the bar, with a divider between sections. Quick actions sit in its **Actions** menu.
  - An action that already has a button of its own is marked `ownButton` in the config and left out of that menu: New
    enquiry (the header button) and Schedule class (the page's button). The command palette still lists it.
  - `barButton` ("primary" or "secondary") makes an action a button at the right of the bar, beside Actions: Enroll and
    pay. The one the header already shows (`headerAction`) is left out.
  - The header button is New enquiry; in Demo Mode, which has no leads, it is Enroll and pay.
  - When the entries don't fit, the bar scrolls sideways and brings the current one into view.
  - Settings also has a filter in it, which filters the screen and never the entries.

### 3.2 Primary sidebar

Each group has a saved **key** (`NAV_GROUPS`, used by `nav.collapsedGroups` and role presets; keys never change) and a
**label** (`NAV_GROUP_LABELS`). Shown as "Label (key)":

- **Front desk (Operations):** Gym desk · Attendance · Members · Classes · Complaints
- **Finance (Revenue):** Payments & invoices · Counter sales · Inventory · Expenses
- **Team & floor (Training & Floor):** Trainers · Shifts · Announcements · Equipment
- **Training (Training):** Portal · Workouts · Assessments (trainer and member only)
- **Insights (Insights):** Analytics · Reports & exports
- **Administration (Administration):** Staff accounts · Branches (owners: manage and compare) · Audit log · Health data & privacy · Reconciliation. "Import
  members" is a Members quick action, not a sidebar item.

Members (role `member`) see one list without headings, in this order: Portal, Classes, Workouts, Assessments,
Announcements (`FLAT_NAV_ROLES`, `FLAT_NAV_ORDER`).

### 3.3 Module menus (the Glass Bar)

- **Members**: shown on `/members`, `/members/new`, `/members/import`, `/leads`, `/leads/new` and `/plans`.
  - Destinations: Directory (`/members`; its status dropdown has an **Inactive members** group, `?status=…`) ·
    Membership plans (`/plans`, desk; moved here from Finance on 2026-12-25) · Leads (`/leads`, server only) · Member accounts (`/members?tab=account`) · Issues (`/members?tab=issues`).
  - Buttons: Enroll and pay (`/members/new`; `/members?tab=add` forwards there). Pay now is
    in its Payment step, not on the bar. New enquiry (`/leads/new`, server only) is in the header.
  - Quick actions: Import CSV (`/members/import`, management, server only).
  - **Removed (duplicates of primary items):** Payments & invoices, Attendance, Renewals, Complaints.
    `?tab=payments` etc. keep redirecting, so old links still work.
- **Classes** (2026-12-25): shown on `/classes` and `/classes/new`.
  - Destinations: Schedule (`/classes`; Month, Week, Agenda and Day views) · Assignments (`/classes?tab=assignments`,
    desk: the trainer of each class, and adding a member to one) · Bookings & waitlists (`/classes?tab=bookings`, staff) · On-demand classes
    (`/classes?tab=on-demand`, the video library that used to sit under the schedule).
  - Quick actions: Schedule class (`/classes/new`, desk). Trainers is a Related link.
  - The dates on screen are a button that opens a month calendar; choosing a day goes to its week (or month).
  - Schedule, Assignments and Bookings share one read: `GET /classes?include=trainers` with `from` and `to`,
    then `GET /classes` when the dates change (a month asks for its whole weeks). Before, the page asked for the oldest classes first, so a gym with a longer
    history saw an empty week.
- **Settings** opens from the gear in the header (phones: from the menu drawer) and nowhere else; the account menu
  holds only who is signed in, the color theme and Logout. Its menu: Overview (All settings) · This branch (Branch & policies) · All branches (Branches) ·
  Personal (Gym desk layout, Appearance & menu, Account & security), with the same roles as today. Team & compliance
  left the menu (each of its tools is a sidebar page); `/settings/team` forwards to Staff accounts. A test checks that
  no Settings entry duplicates a sidebar page. It moves onto the shared component and
  stays highlighted while you type a filter. Labels are sentence case. Account & security
  is server only (it was already hidden in demo by the route list).
- **Attendance**: also has Follow-up › Renewals (`/renewals`, desk) and Messages (`/messages`, management, server only),
  since 2026-12-24 at the owner's request; their addresses did not change. It has Door access › Door punches (`/attendance/punches`, desk) and Biometric devices
  (`/attendance/devices`, management), both server only, since 2026-12-24. `/attendance` is otherwise one page, so its
  bar lists **sections of that page**, as in-page
  anchors under "On this page": Occupancy (server only), Check-in, Activity log. No placeholder pages are added. The
  current anchor follows `location.hash` (`aria-current="location"`); there is no scroll spy.
  - Filters stay in the page. The header `ViewCustomizer`'s "Default view / filter" was first read as a duplicate of
    the log's select, but it is a saved preference, not a second live filter, so it stays; its options now include
    Biometric, like the log's select.
- **Payments**: Collect payment (`/enroll/payment`, desk) asks for the member, then collects what is due or records an
  advance. Pay now setup (`/billing/pay-now`, management). Both are palette entries and buttons on Payments & invoices.

### 3.3a Related pages

Pages that belong to one workflow but different modules link to each other in their header ("Related", beside Back). The
sets are `RELATED_SETS` in `nav-config.ts` (stock, renewals, door access, privacy requests, people; see
`navigation-review.md` §9). `PageHeader` renders them for the current route (or the `relatedTo` it is given) through
`relatedPages`, which applies the same visibility rules as the menus. They are links between modules, so they are never
in a secondary menu.

### 3.3b Where each outside connection lives

A connection is set up on the page where its work happens. There is no Integrations page:
`/settings/integrations` forwards to Settings, so old bookmarks still open.

| Connection | Page | Who |
|---|---|---|
| Razorpay (Pay now) | `/billing/pay-now`, or the Pay now form itself | Owner edits; Manager reads |
| SMS, WhatsApp and email relay, and the message queue | `/messages` | Owner edits; Manager reads and sends |
| Biometric devices (TimeWatch iDMS) | `/attendance/devices` | Owner and Manager |
| Door punches and their review | `/attendance/punches` | Desk; fetching and linking are Owner and Manager |
| Video library (Bunny Stream, .NET only) | `/classes?tab=on-demand`, only where the server supports video | Owner |

### Page header (2026-12-24)

`PageHeader` has two rows:

1. **Where you can go:** the way back on the left ("Back to Members"), Related links on the right.
2. **Where you are and what you can do:** title, status badge and subtitle on the left, the page's actions on the right.

Rules:

- **One way back.** Every page except the viewer's home page has it. It goes to the nearest page above that has an
  address (`pageTrail` and `homePage` in `nav-model.ts`), so a new page gets it without asking. A page passes `backHref`
  or `breadcrumbs` only to name something the route does not say, such as a member.
- **No visible trail.** It repeated the title and Back, and the sidebar already marks the module. The way back keeps the
  `Breadcrumb` landmark for screen readers.
- **Status goes in `status`**, beside the title, never among the actions.
- **Actions share one height.** The header sizes them, so a page passes plain buttons, links and selects.
- **Phones:** title first, then Related, then the actions; every control is at least 44 px high.
- The header sits on the page's gradient, so its quiet text uses `--color-text-on-canvas`, which is stronger than the
  secondary text colour used on cards.

### Edit mode (2026-12-24)

Pages that show a saved record open read only. An **Edit mode** switch in the header (or in the record's card) turns
editing on for that page; it starts off on every visit and is remembered nowhere (`shared/ui/edit-mode.tsx`).

- **Needs it:** changing saved details and settings, and actions that end something (cancel a membership, archive a plan,
  close a branch, erase a member).
- **Never needs it:** everyday work (check-in, collect payment, renew, freeze and resume, book a class) and creating
  something new.
- It guards against slips. It is not a permission: the server checks the role on every write either way, and a viewer who
  may not edit sees no switch.
- Used on: member profile, enquiry, trainer, plans, staff accounts, shifts, equipment, class, branches, Settings › This
  branch.

### 3.4 Controls

What each control does, everywhere (agreed 2026-12-22):

| Control                | Behaviour                                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------------------------- |
| Primary sidebar item   | Switches business module.                                                                             |
| Glass Bar entry | Opens a workspace inside the module. |
| Sidebar chevron        | Collapses or expands that sidebar (state saved).                                                      |
| Back | Moves up to the page above and names it ("Back to Members"); in a workflow, to the step before. |
| Next | Only in a workflow: moves to the next step and names it ("Continue to Payment"). |
| Cancel                 | Leaves the current operation without saving, and asks first if work would be lost.                    |

Pages that follow a workflow but are not steps of it say where they go ("Send welcome message", "Account history"),
not "Next". The Enroll and pay flow (`member-onboarding.md`) is the reference workflow.

Detail:

- **Back.** `PageHeader` gets its default from the config:
  - Detail pages and secondary destinations go to the owning module's main page, labelled with its config name
    ("Members", "Payments & invoices", …) unless the screen passes its own `backLabel` (member history keeps "Member
    profile").
  - It is one `<Link>` that reads "Back to ‹label›". A screen that needs custom behaviour passes
    `onBack` and gets a button. The `router.back()` fallback is gone.
  - The Members private tab history goes away: tabs are real URLs, so the browser Back button works.
- **Next.** Workflows use `FlowStepper`. Steps inside one page pass `onSelect` (done steps reopen them), and a
  skipped step stays in the bar marked "skipped", so the count never changes.
- **Collapse.** One hook and one button style for the primary sidebar and group toggles.
  Every state is persisted and exposes `aria-expanded`/`aria-controls`.

### 3.5 Unchanged

Every route and URL (including `?tab=` links), every role rule, the saved group keys, pins and hidden items, Forge
tokens and look (restyled later, on 2026-12-25), the command palette's shortcut, the demo-store behaviour. The header button is **Enroll & pay**
(`/members/new`, `HEADER_ACTION`; until 2026-12-25 it was Enquiry, which is now under Members › Actions); the `primaryAddRoute` preference and the Members menu's "Enroll &
collect" entry are gone (Round 18).

## 4. Rollout, tests and open items

Done, in order: config and model; primary sidebar, palette, mobile bar, account menu and Settings customizer on the
config (lists A–F deleted); Members and Settings rails on the shared component, and the rail added to Inactive, Import
and Leads; Attendance rail; Back defaults; one collapse button and hook.

Regression tests (`tests/unit/shared/navigation/nav-model.test.ts`,
`tests/integration/shared/navigation/secondary-nav.test.tsx`, `app-shell-nav.test.tsx`):

- Every `page.tsx` route has exactly one owner, and every nav href is an existing route.
- No href appears twice in the primary sidebar or twice in one secondary menu.
- For every role, visibility equals `canAccessRoute`; demo hides `serverOnly` items.
- `ownerOf` gives exactly one primary item for every route and for detail pages.
- Rendered shell: exactly one `aria-current="page"` in the primary nav; collapse buttons expose `aria-expanded`;
  secondary items are links.
- PageHeader Back is one link that names the nearest page above, or a button with `onBack`; the page's name appears only
  in the title.
- Round 18 (`related pages` block in `nav-model.test.ts`, `related-pages.test.tsx`): every related page is a menu
  entry, each set has two or more pages, no health-data pages, per-role links, the Members tab override, nothing
  without a role.
- Round 17 (`hierarchy` block in `nav-model.test.ts`, `settings-navigation.test.tsx`): group order and labels per
  role, saved keys kept, members' flat list, no Settings entry duplicating a sidebar page, `/settings/team` forwarding,
  Enroll and pay's one address and the header button's name.

Open items:

- The Members header no longer has an "Import CSV" button; import is a quick action in the Members menu.
- A pin or hide saved for "Import members" in the primary sidebar no longer applies (the item left the sidebar).
- Old `/settings?section=…` links still open the right section but do not highlight an entry in the bar.
- No scroll spy on the Attendance bar: the current entry changes when you click it, not when you scroll.

## Fitting the screen (2026-12-25)

- The content area has no fixed width: it uses the whole window beside the sidebar, on a phone as on a wide monitor.
- Page grids respond to the space they have, not to the window: `<main>` is a
  size container, so use `@xl:`, `@2xl:`, `@3xl:`, `@5xl:` for columns inside a page. `sm:`, `lg:` and so on are for the
  shell itself (sidebar, header, bottom bar) and for sign-in and setup. A dialog is outside the page, so it does not match them.
- Lists of cards use `grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))]`: as many columns as fit.
- Longer forms are made of `FormSection` (`shared/ui/form-section.tsx`): one, two or four fields a row.
- Whole numbers (days, seats, quantities) are typed in `WholeNumberInput`: digits only, no steppers, no leading zero.
