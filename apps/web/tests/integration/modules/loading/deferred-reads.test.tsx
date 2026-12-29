// @vitest-environment jsdom
// Which requests each screen sends, when it sends them, and that one failure leaves the rest of the page working
// (docs/architecture/loading-strategy.md).
import React from "react";
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiProblemError } from "@/shared/api/client";

// Whole screens render here: allow for a busy machine.
vi.setConfig({ testTimeout: 20_000 });
configure({ asyncUtilTimeout: 5_000 });

type Answer = unknown | ((path: string) => unknown);
let answers: Record<string, Answer> = {};
let role = "owner";

/** Answers by path prefix, the longest match first; anything not listed fails like a server error. */
const apiFetch = vi.fn(async (path: string) => {
  const key = Object.keys(answers)
    .filter((prefix) => path.startsWith(prefix))
    .sort((a, b) => b.length - a.length)[0];
  const answer = key === undefined ? undefined : answers[key];
  if (answer === undefined) throw new ApiProblemError(500, { status: 500, title: "Error", detail: `No ${path}` });
  return { data: typeof answer === "function" ? await answer(path) : answer, etag: null };
});
const sent = (prefix: string) => apiFetch.mock.calls.filter(([path]) => path.startsWith(`/api/v1${prefix}`)).length;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams("id=trn_1"),
}));
vi.mock("@/shared/config/mode", async (original) => ({
  ...(await original<object>()),
  isDemoMode: () => false,
}));
vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../../support/permissions");
  const branches = [{ id: "br_1", name: "Main", timeZone: "Asia/Kolkata", currency: "INR", isCurrent: true }];
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: () => ({
      user: { id: "usr_1", role },
      authenticated: true,
      branchId: "br_1",
      branchCurrency: "INR",
      branchTimeZone: "Asia/Kolkata",
      branchClosed: false,
      branchesStatus: "ready",
      branches,
      apiFetch,
    }),
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { ThemeProvider } from "@/shared/theme/theme-context";
import { ServerBillingView } from "@/modules/billing/screens/billing/server-view";
import CounterScreen from "@/modules/billing/screens/counter-screen";
import { BiometricSettingsPanel } from "@/modules/biometrics/components/biometric-settings-panel";
import TrainerDetailScreen from "@/modules/catalog/screens/trainer-detail-screen";
import { ServerPlansView } from "@/modules/catalog/screens/plans/server-view";
import { ServerClassesView } from "@/modules/classes/screens/classes/server-view";
import { MemberIssuesPanel } from "@/modules/members/components/panels/issues-panel";
import AssetsScreen from "@/modules/operations/screens/assets-screen";

function show(ui: React.ReactNode) {
  return render(
    <ThemeProvider>
      <DemoStoreProvider>
        <CustomizationProvider>{ui}</CustomizationProvider>
      </DemoStoreProvider>
    </ThemeProvider>,
  );
}

const page = (items: unknown[], nextCursor: string | null = null) => ({ items, nextCursor });
const overview = { gymDay: "2026-12-23", currency: "INR", outstandingMinor: 450000, openInvoicesCount: 3 };
const invoice = (id: string) => ({
  id,
  number: `INV-${id}`,
  memberId: "mem_1",
  memberName: "Asha Rao",
  memberCode: "M-1",
  issueDate: "2026-12-01",
  dueDate: "2026-12-05",
  status: "issued",
  totalMinor: 100000,
  outstandingMinor: 100000,
  currency: "INR",
});
const mapping = (id: string, syncStatus = "synced") => ({
  id,
  memberId: "mem_1",
  memberName: `Member ${id}`,
  memberCode: "M-1",
  deviceSerial: "SN1",
  externalUserId: id,
  syncStatus,
  lastError: null,
  cardNumber: null,
  accessTo: null,
});

beforeEach(() => {
  apiFetch.mockClear();
  role = "owner";
  answers = { "/api/v1/me/preferences": {} };
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    });
  }
});
afterEach(() => cleanup());

describe("Payments & invoices", () => {
  it("reads only the invoices again when the tab changes", async () => {
    answers["/api/v1/invoices"] = page([invoice("1")]);
    answers["/api/v1/payments"] = page([]);
    answers["/api/v1/overview"] = overview;
    show(<ServerBillingView />);
    expect(await screen.findByText("INV-1")).toBeInTheDocument();
    expect(await screen.findByText("3 unpaid invoices")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Paid" }));
    await waitFor(() => expect(sent("/invoices?")).toBe(2));
    expect(sent("/payments")).toBe(1);
    expect(sent("/overview")).toBe(1);
  });

  it("never shows a zero balance while the total is missing, and recovers it alone", async () => {
    answers["/api/v1/invoices"] = page([invoice("1")]);
    answers["/api/v1/payments"] = page([]);
    show(<ServerBillingView />);
    const summary = screen.getByRole("region", { name: "Billing summary" });
    expect(within(summary).getAllByText("Loading…").length).toBeGreaterThan(0);
    expect(await screen.findByText("INV-1")).toBeInTheDocument();
    const retry = await within(summary).findByRole("button", { name: "Try again: Outstanding balance" });
    expect(within(summary).queryByText(/unpaid invoices/)).not.toBeInTheDocument();
    answers["/api/v1/overview"] = overview;
    fireEvent.click(retry);
    expect(await within(summary).findByText("3 unpaid invoices")).toBeInTheDocument();
    expect(sent("/invoices?")).toBe(1);
  });
});

describe("Counter", () => {
  it("still sells products when the cash desk cannot be loaded", async () => {
    answers["/api/v1/inventory"] = {
      nextCursor: null,
      items: [{ id: "itm_1", name: "Shaker", unit: "pc", onHand: 4, salePriceMinor: 30000, currency: "INR" }],
    };
    show(<CounterScreen />);
    expect(await screen.findByText("Shaker")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Try again: the cash desk" })).toBeInTheDocument();
    // Offering "Open cash desk" here would be wrong: one may already be open.
    expect(screen.queryByRole("button", { name: "Open cash desk" })).not.toBeInTheDocument();
  });
});

describe("Needs attention", () => {
  it("asks the server for failed syncs only, and one failing queue leaves the others", async () => {
    answers["/api/v1/invoices"] = page([invoice("1")]);
    answers["/api/v1/integrations/biometrics/mappings"] = page([mapping("a", "failed")]);
    show(<MemberIssuesPanel onCollectForMember={vi.fn()} onOpenAccount={vi.fn()} />);
    expect(await screen.findByText(/Member a/)).toBeInTheDocument();
    expect(screen.getByText("1 open")).toBeInTheDocument();
    expect(sent("/integrations/biometrics/mappings?status=failed")).toBe(1);
    expect(sent("/integrations/biometrics/mappings")).toBe(1);
    expect(await screen.findByRole("button", { name: "Try again: deletion requests" })).toBeInTheDocument();
    expect(screen.queryByText("No pending member deletion requests.")).not.toBeInTheDocument();
  });

  it("does not claim that everything is settled when balances could not be loaded", async () => {
    role = "reception";
    show(<MemberIssuesPanel onCollectForMember={vi.fn()} onOpenAccount={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Try again: unpaid balances" })).toBeInTheDocument();
    expect(screen.queryByText(/settled/)).not.toBeInTheDocument();
    expect(sent("/integrations")).toBe(0);
    expect(sent("/members/deletion-requests")).toBe(0);
  });
});

describe("Biometric gateway", () => {
  const connector = (enabled: boolean) => ({
    connector: { baseUrl: "https://idms.test", allowLanHttp: false, enabled, lastError: null, apiKeyMask: "••" },
    devices: [],
  });

  it("does not read linked members or punches while the gateway is off", async () => {
    answers["/api/v1/integrations/biometrics"] = connector(false);
    show(<BiometricSettingsPanel />);
    expect(await screen.findByText("Not connected")).toBeInTheDocument();
    expect(sent("/integrations/biometrics/mappings")).toBe(0);
    expect(sent("/integrations/biometrics/punches")).toBe(0);
  });

  it("pages linked members, searches on the server and leaves the other cards alone", async () => {
    answers["/api/v1/integrations/biometrics"] = connector(true);
    answers["/api/v1/integrations/biometrics/mappings"] = page([mapping("a")], "c1");
    answers["/api/v1/integrations/biometrics/mappings?cursor=c1"] = page([mapping("b")]);
    answers["/api/v1/integrations/biometrics/mappings?q=zed"] = page([]);
    show(<BiometricSettingsPanel />);
    expect(await screen.findByText("1+ linked")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load more linked members" }));
    expect(await screen.findByText(/Member b/)).toBeInTheDocument();
    expect(screen.getByText("2 linked")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search linked members"), { target: { value: "zed" } });
    expect(await screen.findByText("No linked members match")).toBeInTheDocument();
    // Punches have their own page.
    expect(sent("/integrations/biometrics/punches")).toBe(0);
  });
});

describe("Equipment", () => {
  const asset = { id: "ast_1", assetTag: "TM-1", name: "Treadmill", location: "", status: "in_service", version: 1 };
  const task = (id: string) => ({
    id,
    assetId: "ast_1",
    description: `Service ${id}`,
    dueOn: "2026-12-20",
    status: "open",
    assigneeUserId: null,
    overdue: true,
    version: 1,
  });

  it("pages maintenance tasks and shows them when the registry fails", async () => {
    answers["/api/v1/maintenance"] = (path: string) =>
      path.includes("cursor=c1")
        ? page([task("two")])
        : {
            ...page([task("one")], "c1"),
            included: { assets: null, staff: { items: [] }, unavailable: ["assets"] },
          };
    show(<AssetsScreen />);
    expect(await screen.findByText("Service one")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Try again: equipment" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load more tasks" }));
    expect(await screen.findByText("Service two")).toBeInTheDocument();
    answers["/api/v1/assets"] = { items: [asset] };
    fireEvent.click(screen.getByRole("button", { name: "Try again: equipment" }));
    expect(await screen.findByText("Treadmill")).toBeInTheDocument();
    // One opening request (apiFetch, a stand-in here, sends identical ones once), then the second page alone.
    const reads = apiFetch.mock.calls.map(([path]) => path).filter((path) => path.startsWith("/api/v1/maintenance"));
    expect(new Set(reads).size).toBe(2);
    expect(reads.filter((path) => path.includes("cursor=c1"))).toHaveLength(1);
    expect(sent("/users")).toBe(0);
  });
});

describe("Classes", () => {
  const cls = {
    id: "cls_1",
    name: "Spin",
    trainerId: "trn_1",
    // In the week the page opens on, whenever this runs.
    startsAt: new Date().toISOString(),
    endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    capacity: 10,
    status: "scheduled",
    bookedCount: 0,
    waitlistCount: 0,
  };

  it("shows the schedule without waiting for trainer names, and trainers do not ask for them", async () => {
    role = "trainer";
    answers["/api/v1/classes"] = page([cls]);
    show(<ServerClassesView />);
    expect(screen.queryByText("No classes this week.")).not.toBeInTheDocument();
    expect((await screen.findAllByText("Spin")).length).toBeGreaterThan(0);
    expect(sent("/trainers")).toBe(0);
    expect(sent("/overview")).toBe(0);
  });

  it("asks for the week on screen only, and for the next one when it is opened", async () => {
    answers["/api/v1/classes"] = page([]);
    answers["/api/v1/trainers"] = { items: [] };
    show(<ServerClassesView />);
    expect(await screen.findByText("No classes this week.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    const weeks = () =>
      apiFetch.mock.calls
        .map(([path]) => new URL(String(path), "http://forge.test"))
        .filter((url) => url.pathname.includes("/classes"))
        .map(({ searchParams }) => ({ from: searchParams.get("from") ?? "", to: searchParams.get("to") ?? "" }));
    await waitFor(() => expect(new Set(weeks().map((week) => week.from)).size).toBe(2));
    for (const { from, to } of weeks()) {
      expect(new Date(from).getUTCDay()).toBe(1);
      expect(Date.parse(to) - Date.parse(from)).toBe(6 * 86_400_000);
    }
  });

  it("says the schedule could not be loaded instead of that there are no classes", async () => {
    answers["/api/v1/trainers"] = { items: [] };
    show(<ServerClassesView />);
    expect(await screen.findByRole("button", { name: "Try again: classes" })).toBeInTheDocument();
    expect(screen.queryByText("No classes this week.")).not.toBeInTheDocument();
  });
});

describe("Plans and trainer details", () => {
  it("reads the plans alone, and says when they could not be loaded", async () => {
    show(<ServerPlansView />);
    expect(await screen.findByRole("button", { name: "Try again: membership plans" })).toBeInTheDocument();
    expect(screen.queryByText(/No membership plans created yet/)).not.toBeInTheDocument();
    answers["/api/v1/plans"] = { items: [] };
    fireEvent.click(screen.getByRole("button", { name: "Try again: membership plans" }));
    expect(await screen.findByText(/No membership plans created yet/)).toBeInTheDocument();
    expect(sent("/overview")).toBe(0);
  });

  it("keeps the trainer's profile when the class list fails", async () => {
    answers["/api/v1/trainers/trn_1"] = {
      id: "trn_1",
      name: "Dev Shah",
      specialty: "Strength",
      email: null,
      phone: null,
      availability: [],
    };
    answers["/api/v1/members"] = page([]);
    show(<TrainerDetailScreen />);
    expect((await screen.findAllByText("Dev Shah")).length).toBeGreaterThan(0);
    expect(await screen.findByText("No members currently assigned.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Try again: scheduled classes" })).toBeInTheDocument();
  });
});
