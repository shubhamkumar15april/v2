// @vitest-environment jsdom
// The Owner's Branches page: what it reads and when, and what each action sends.
import React from "react";
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiProblemError } from "@/shared/api/client";

vi.setConfig({ testTimeout: 20_000 });
configure({ asyncUtilTimeout: 5_000 });

type Options = { method?: string; ifMatch?: number; body?: Record<string, unknown> };
const mocks = vi.hoisted(() => ({
  tab: "",
  push: vi.fn(),
  switchBranch: vi.fn(async () => undefined),
  createBranch: vi.fn(async (input: { name: string }) => ({ id: "br_3", name: input.name })),
  refreshBranches: vi.fn(async () => undefined),
  refreshSession: vi.fn(async () => undefined),
}));
let branches: Record<string, unknown>[] = [];
let refuse: ApiProblemError | null = null;

const branch = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  timeZone: "Asia/Kolkata",
  currency: "INR",
  defaultCountryCode: "+91",
  financialYearStartMonth: 4,
  isDefault: false,
  isCurrent: false,
  version: 3,
  activeMembers: 12,
  staffCount: 2,
  address: null,
  upiVpa: null,
  upiPayeeName: null,
  closedAt: null,
  ...extra,
});
const user = (id: string, displayName: string, role: string, branchIds: string[]) => ({
  id,
  displayName,
  role,
  branchIds,
  email: `${id}@example.test`,
  status: "active",
  version: 5,
});
const figures = (branchId: string, name: string, currency: string) => ({
  branchId,
  name,
  currency,
  isCurrent: branchId === "br_1",
  closedAt: null,
  fromDay: "2026-12-01",
  toDay: "2026-12-24",
  activeMembers: 10,
  checkIns: 5,
  paymentsMinor: 150000,
  refundsMinor: 0,
  expensesMinor: 40000,
  newMembers: 1,
  renewals: 2,
  expiringSoon: 3,
  classBooked: 0,
  classCapacity: 0,
  openIncidents: 0,
});

const apiFetch = vi.fn(async (path: string, options: Options = {}) => {
  const answer = (data: unknown) => ({ data, etag: null });
  if (options.method) {
    if (refuse) throw refuse;
    if (options.method === "PATCH") {
      const id = path.split("/").pop();
      branches = branches.map((b) =>
        b.id !== id
          ? b
          : {
              ...b,
              version: Number(b.version) + 1,
              name: options.body?.name ?? b.name,
              closedAt: options.body?.closed ? "2026-12-24T00:00:00.000Z" : null,
            },
      );
      return answer(branches.find((b) => b.id === id));
    }
    return answer({});
  }
  if (path.startsWith("/api/v1/branches/overview")) {
    const rollup = path.includes("last-month");
    return answer({
      period: "this-month",
      generatedAt: "2026-12-24T06:30:00.000Z",
      source: rollup ? "rollup" : "live",
      asOf: rollup ? "2026-12-24T06:00:00.000Z" : "2026-12-24T06:30:00.000Z",
      items: [figures("br_1", "Main", "INR"), figures("br_2", "South", "INR"), figures("br_4", "Dubai", "AED")],
      totals: [
        { ...figures("", "", "INR"), branches: 2, paymentsMinor: 300000, expensesMinor: 80000, activeMembers: 20 },
        { ...figures("", "", "AED"), branches: 1 },
      ],
    });
  }
  if (path.includes("/history"))
    return answer({
      items: [
        {
          id: "a1",
          occurredAt: "2026-12-20T06:30:00.000Z",
          action: "branch.closed",
          actorName: "Asha Rao",
          actorRole: "owner",
          metadataJson: '{"reason": "Flood repairs"}',
        },
      ],
      nextCursor: null,
    });
  if (path.startsWith("/api/v1/branches")) return answer({ currentBranchId: "br_1", items: branches });
  if (path.startsWith("/api/v1/users"))
    return answer({
      items: [
        user("u1", "Asha Rao", "owner", ["br_1", "br_2"]),
        user("u2", "Ravi Shah", "reception", ["br_1"]),
        user("u3", "Mina Das", "member", ["br_1"]),
      ],
      nextCursor: null,
    });
  throw new Error(`Unexpected ${path}`);
});
const reads = (part: string) => apiFetch.mock.calls.filter(([path, o]) => !o?.method && path.includes(part)).length;
const writes = () => apiFetch.mock.calls.filter(([, o]) => o?.method).map(([path, o]) => ({ path, ...o }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  usePathname: () => "/branches",
  useSearchParams: () => new URLSearchParams(mocks.tab),
}));
vi.mock("@/shared/config/mode", async (original) => ({
  ...(await original<object>()),
  isDemoMode: () => false,
}));
vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: () => ({
      user: { id: "u1", role: "owner" },
      authenticated: true,
      branchId: "br_1",
      branchCurrency: "INR",
      branchTimeZone: "Asia/Kolkata",
      branchClosed: false,
      branches: [],
      apiFetch,
      ...mocks,
    }),
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import BranchesScreen from "@/modules/organization/screens/branches-screen";

const show = () =>
  render(
    <DemoStoreProvider>
      <BranchesScreen />
    </DemoStoreProvider>,
  );
const south = async () => within(await screen.findByRole("group", { name: "South" }));
const editing = async () => {
  const card = await south();
  fireEvent.click(screen.getByRole("switch", { name: "Edit mode" }));
  return card;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tab = "";
  refuse = null;
  branches = [branch("br_1", "Main", { isCurrent: true }), branch("br_2", "South")];
});
afterEach(() => cleanup());

describe("Branches page", () => {
  it("reads only the branch list until something is opened", async () => {
    show();
    const card = await south();
    expect(apiFetch).toHaveBeenCalledTimes(1);
    // Changing a branch needs Edit mode; reading its history does not.
    for (const name of ["Edit details", "Staff", "Close branch"])
      expect(card.queryByRole("button", { name })).toBeNull();
    fireEvent.click(card.getByRole("button", { name: "History" }));
    expect(await card.findByText("Flood repairs")).toBeTruthy();
    expect(card.getByText(/Asha Rao/)).toBeTruthy();
    expect(reads("/history")).toBe(1);
    expect(reads("/users") + reads("/overview")).toBe(0);
  });

  it("closes a branch with a reason and password, then shows it closed and refreshes the shell", async () => {
    show();
    const card = await editing();
    fireEvent.click(card.getByRole("button", { name: "Close branch" }));
    const submit = card.getAllByRole("button", { name: "Close branch" }).at(-1) as HTMLButtonElement;
    fireEvent.change(card.getByLabelText(/Why is it closing/), { target: { value: "Lease ended" } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(card.getByLabelText("Your current password"), { target: { value: "secret" } });
    fireEvent.click(submit);
    expect(await screen.findByText(/"South" is closed/)).toBeTruthy();
    expect(writes()).toEqual([
      {
        path: "/api/v1/branches/br_2",
        method: "PATCH",
        ifMatch: 3,
        body: { closed: true, closeReason: "Lease ended", currentPassword: "secret" },
      },
    ]);
    expect(card.getByText("Closed")).toBeTruthy();
    expect(card.getByRole("button", { name: "Reopen branch" })).toBeTruthy();
    expect(mocks.refreshBranches).toHaveBeenCalled();
    expect(mocks.refreshSession).toHaveBeenCalled();
    // Main is now the only open branch, so it offers no way to close.
    const main = within(screen.getByRole("group", { name: "Main" }));
    fireEvent.click(main.getByRole("button", { name: "Close branch" }));
    expect(main.getByText(/This is the only open branch/)).toBeTruthy();
  });

  it("asks for the password before changing who UPI payments go to, and keeps the form when a save is refused", async () => {
    show();
    const card = await editing();
    fireEvent.click(card.getByRole("button", { name: "Edit details" }));
    fireEvent.change(card.getByLabelText("UPI ID (VPA)"), { target: { value: "south@okaxis" } });
    fireEvent.click(card.getByRole("button", { name: "Save branch" }));
    expect((await card.findByRole("alert")).textContent).toContain("Enter your current password");
    expect(writes()).toHaveLength(0);

    refuse = new ApiProblemError(412, { status: 412, title: "Changed", detail: "Someone else changed this." });
    fireEvent.change(card.getByLabelText(/Your current password/), { target: { value: "secret" } });
    fireEvent.click(card.getByRole("button", { name: "Save branch" }));
    expect(await card.findByText("Someone else changed this.")).toBeTruthy();
    expect((card.getByLabelText("UPI ID (VPA)") as HTMLInputElement).value).toBe("south@okaxis");
  });

  it("gives a staff account access to the branch and leaves owners and member logins out of it", async () => {
    show();
    const card = await editing();
    fireEvent.click(card.getByRole("button", { name: "Staff" }));
    fireEvent.click(await card.findByRole("button", { name: "Give access to Ravi Shah" }));
    expect(card.queryByText("Mina Das")).toBeNull();
    expect(card.getByText("Owner of this branch")).toBeTruthy();
    fireEvent.change(card.getByLabelText("Your current password"), { target: { value: "secret" } });
    fireEvent.click(card.getByRole("button", { name: "Give access" }));
    await screen.findByText("Ravi Shah can now work in South.");
    expect(writes()).toEqual([
      {
        path: "/api/v1/users/u2/branches",
        method: "PUT",
        ifMatch: 5,
        body: { branchIds: ["br_1", "br_2"], currentPassword: "secret" },
      },
    ]);
  });

  it("compares branches when that tab is open, totals each shared currency, and opens a branch's desk", async () => {
    mocks.tab = "tab=compare";
    show();
    const table = within(await screen.findByRole("table"));
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(table.getByText("INR total")).toBeTruthy();
    expect(table.queryByText("AED total")).toBeNull();
    const rupees = within(screen.getByRole("region", { name: "All branches in INR" }));
    expect(rupees.getByText("INR · 2 branches")).toBeTruthy();
    expect(rupees.getByText("Left after expenses").nextSibling?.textContent).toMatch(/2,200/);
    expect(
      within(screen.getByRole("region", { name: "All branches in AED" })).getByText("AED · 1 branch"),
    ).toBeTruthy();
    expect(screen.getByText(/They are never added together/)).toBeTruthy();
    expect(screen.getByText(/^Live figures from/)).toBeTruthy();
    fireEvent.click(table.getByRole("button", { name: "Open the gym desk of South" }));
    await waitFor(() => expect(mocks.switchBranch).toHaveBeenCalledWith("br_2", "/overview"));
    fireEvent.click(screen.getByRole("button", { name: "Last month" }));
    await waitFor(() => expect(reads("period=last-month")).toBe(1));
    expect(await screen.findByText(/come from the daily summaries, up to/)).toBeTruthy();
  });
});
