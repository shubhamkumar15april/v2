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
| **Attendance** (Front desk)                                                          | `/attendance`                                                                                                                                  | desk                                           |
| **Members** (Front desk)                                                             | `/members`, `/members/view`, `/members/history`, `/members/new`, `/members/inactive`, `/members/import`, `/enroll/**`, `/leads`, `/leads/view` | staff (sub-routes narrower: see `ROUTE_ROLES`) |
| Renewals (Front desk)                                                                | `/renewals`                                                                                                                                    | desk                                           |
| Classes (Front desk)                                                                 | `/classes`, `/classes/new`, `/classes/view`                                                                                                    | all (new: desk)                                |
| Complaints (Front desk)                                                              | `/complaints`                                                                                                                                  | desk                                           |
| Payments & invoices (Finance)                                                        | `/billing`, `/billing/invoices/view`, `/billing/payments/view`                                                                                 | desk                                           |
| Counter sales / Inventory / Membership plans (Finance)                               | `/counter`, `/inventory`, `/plans`                                                                                                             | desk                                           |
| Expenses (Finance)                                                                   | `/expenses`                                                                                                                                    | management                                     |
| Trainers (Team & floor)                                                              | `/trainers`, `/trainers/view`                                                                                                                  | desk (view: staff)                             |
| Shifts / Announcements / Equipment (Team & floor)                                    | `/shifts`, `/announcements`, `/assets`                                                                                                         | staff / all / maintenance                      |
| Portal / Workouts / Assessments (Training)                                           | `/portal`, `/workouts`, `/assessments`                                                                                                         | trainer, member                                |
| Analytics / Reports & exports (Insights)                                             | `/insights`, `/reports`                                                                                                                        | management                                     |
| Staff accounts / Audit log / Health data & privacy / Reconciliation (Administration) | `/accounts`, `/audit`, `/retention`, `/admin/reconciliation`                                                                                   | management / owner                             |
| **Settings** (header gear + account menu)                                            | `/settings`, `/settings/[section]`, `/my-account`                                                                                              | all (sections narrower)                        |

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
- `secondary-nav.tsx`, one secondary sidebar used by every module that has one:
  - Real `<Link>`s; `aria-current="page"` on exactly one item.
  - A "Quick actions" section, kept visually apart from the destinations.
  - A collapse state persisted per module in preferences (`nav.collapsedRails`). Older saved preferences still load,
    because the field is optional.
  - The same "Collapse/Expand ‹module› menu" button, with `aria-expanded` and `aria-controls`.
  - On phones and tablets it is a horizontal scrolling strip with a label.

### 3.2 Primary sidebar

Each group has a saved **key** (`NAV_GROUPS`, used by `nav.collapsedGroups` and role presets; keys never change) and a
**label** (`NAV_GROUP_LABELS`). Shown as "Label (key)":

- **Front desk (Operations):** Gym desk · Attendance · Members · Renewals · Classes · Complaints
- **Finance (Revenue):** Payments & invoices · Counter sales · Inventory · Membership plans · Expenses
- **Team & floor (Training & Floor):** Trainers · Shifts · Announcements · Equipment
- **Training (Training):** Portal · Workouts · Assessments (trainer and member only)
- **Insights (Insights):** Analytics · Reports & exports
- **Administration (Administration):** Staff accounts · Audit log · Health data & privacy · Reconciliation. "Import
  members" is a Members quick action, not a sidebar item.

Members (role `member`) see one list without headings, in this order: Portal, Classes, Workouts, Assessments,
Announcements (`FLAT_NAV_ROLES`, `FLAT_NAV_ORDER`).

### 3.3 Secondary sidebars

- **Members**: shown on `/members`, `/members/inactive`, `/members/import` and `/leads`, so it no longer disappears
  when you open Inactive or Leads.
  - Destinations: Directory (`/members`) · Inactive members (`/members/inactive`) · Leads (`/leads`, server only) ·
    Member balance (`/members?tab=account`) · Needs attention (`/members?tab=issues`).
  - Quick actions: Add member (`/members/new`; `/members?tab=add` forwards there) · Enroll & collect (`/enroll`) ·
    Import CSV (`/members/import`, management, server only). `/members/new` shows the Members menu too.
  - **Removed (duplicates of primary items):** Payments & invoices, Attendance, Renewals, Plans, Complaints.
    `?tab=payments` etc. keep redirecting, so old links still work.
- **Settings**: Overview (All settings) · This branch (Branch & policies, Integrations) · All branches (Branches) ·
  Personal (Gym desk layout, Appearance & menu, Account & security), with the same roles as today. Team & compliance
  left the menu (each of its tools is a sidebar page); `/settings/team` forwards to Staff accounts. A test checks that
  no Settings entry duplicates a sidebar page. It moves onto the shared component and
  stays highlighted while you type a filter. Labels are sentence case and match the account menu. Account & security
  is server only (it was already hidden in demo by the route list).
- **Attendance**: only one page exists (`/attendance`), so its rail lists **sections of that page**, as in-page
  anchors under "On this page": Occupancy (server only), Check-in, Activity log. No placeholder pages are added. The
  current anchor follows `location.hash` (`aria-current="location"`); there is no scroll spy.
  - Filters stay in the page. The header `ViewCustomizer`'s "Default view / filter" was first read as a duplicate of
    the log's select, but it is a saved preference, not a second live filter, so it stays; its options now include
    Biometric, like the log's select.

### 3.3a Related pages

Pages that belong to one workflow but different modules link to each other under their title ("Related: …"). The sets
are `RELATED_SETS` in `nav-config.ts` (stock, renewals, door access, privacy requests, people; see
`navigation-review.md` §9). `PageHeader` renders them for the current route (or the `relatedTo` it is given) through
`relatedPages`, which applies the same visibility rules as the menus. They are links between modules, so they are never
in a secondary menu.

### 3.4 Controls

What each control does, everywhere (agreed 2026-12-22):

| Control                | Behaviour                                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------------------------- |
| Primary sidebar item   | Switches business module.                                                                             |
| Secondary sidebar item | Opens a workspace inside the module.                                                                  |
| Sidebar chevron        | Collapses or expands that sidebar (state saved).                                                      |
| Back                   | Returns to the previous page or the parent, and says which ("Back to Members", "Back to Membership"). |
| Next                   | Only in a workflow: moves to the next step and names it ("Next: Payment").                            |
| Breadcrumb             | Moves up the page hierarchy.                                                                          |
| Cancel                 | Leaves the current operation without saving, and asks first if work would be lost.                    |

Pages that follow a workflow but are not steps of it say where they go ("Send welcome message", "Account history"),
not "Next". The Add member flow (`member-onboarding.md`) is the reference workflow.

Detail:

- **Back.** `PageHeader` gets its default from the config:
  - Detail pages and secondary destinations go to the owning module's main page, labelled with its config name
    ("Members", "Payments & invoices", …) unless the screen passes its own `backLabel` (member history keeps "Member
    profile").
  - It is one `<Link>` named "Back to ‹label›"; with breadcrumbs (which already name the parent) its text is "Back".
    A screen that needs custom behaviour passes `onBack` and gets a button. The `router.back()` fallback is gone.
  - The Members private tab history goes away: tabs are real URLs, so the browser Back button works.
- **Next.** Workflows use `FlowStepper`. Steps inside one page pass `onSelect` (done steps reopen them), and a
  skipped step stays in the bar marked "skipped", so the count never changes.
- **Collapse.** One hook and one button style for the primary sidebar, the secondary sidebars and group toggles.
  Every state is persisted and exposes `aria-expanded`/`aria-controls`.

### 3.5 Unchanged

Every route and URL (including `?tab=` links), every role rule, the saved group keys, pins and hidden items, Forge
tokens and look, the command palette's shortcut, the demo-store behaviour. The header add button is **Add member**
(`/members/new`), the one member-creation flow; the `primaryAddRoute` preference and the Members menu's "Enroll &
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
- PageHeader Back is one named link, or a button with `onBack`.
- Round 18 (`related pages` block in `nav-model.test.ts`, `related-pages.test.tsx`): every related page is a menu
  entry, each set has two or more pages, no health-data pages, per-role links, the Members tab override, nothing
  without a role.
- Round 17 (`hierarchy` block in `nav-model.test.ts`, `settings-navigation.test.tsx`): group order and labels per
  role, saved keys kept, members' flat list, no Settings entry duplicating a sidebar page, `/settings/team` forwarding,
  Add member's one address and the header button's name.

Open items:

- The Members header no longer has an "Import CSV" button; import is a quick action in the Members menu.
- A pin or hide saved for "Import members" in the primary sidebar no longer applies (the item left the sidebar).
- Old `/settings?section=…` links still open the right section but do not highlight the rail.
- No scroll spy on the Attendance rail: the current entry changes when you click it, not when you scroll.
