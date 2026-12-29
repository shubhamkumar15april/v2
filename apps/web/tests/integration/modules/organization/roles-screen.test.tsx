// @vitest-environment jsdom
// Settings, Roles & assignments: one request opens it, it offers only what the server says, and every change is
// confirmed with the person's own password.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiFetchOptions } from "@/shared/auth/session-context";

const { apiFetch, refreshSession } = vi.hoisted(() => ({ apiFetch: vi.fn(), refreshSession: vi.fn(async () => {}) }));

vi.mock("@/shared/config/mode", async (original) => ({ ...(await original<object>()), isDemoMode: () => false }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/settings/roles",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../../support/permissions");
  const session = {
    user: { id: "us_head", role: "owner" },
    authenticated: true,
    branchId: "br_1",
    branches: [],
    branchTimeZone: "Asia/Kolkata",
    apiFetch,
    refreshSession,
  };
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: () => session,
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { RolesScreen } from "@/modules/organization";

/** As the app does it: the store is always there, and stays unused outside the demo. */
const open = (screenToOpen: React.ReactElement) => render(<DemoStoreProvider>{screenToOpen}</DemoStoreProvider>);

const row = (id: string, displayName: string, role: string, more: object = {}) => ({
  id: `ra_${id}`,
  userId: `us_${id}`,
  displayName,
  email: `${id}@example.com`,
  status: "active",
  role,
  roleName: { org_head: "Organization Head", manager: "Manager" }[role],
  branchId: role === "org_head" ? null : "br_1",
  branchName: role === "org_head" ? null : "Main",
  permissions: {},
  version: 3,
  createdAt: "2026-12-01T05:00:00.000Z",
  createdByName: null,
  own: false,
  canEnd: true,
  canChangePermissions: true,
  ...more,
});
const assignments = [
  row("head", "Kavya Rao", "org_head", { own: true, canEnd: false, canChangePermissions: false }),
  row("manager", "Ishaan Verma", "manager"),
];
let rolesReady: boolean;
let emailCodes: boolean;
let waits: boolean;
const organization = () => ({
  id: "org_main",
  name: "Iron Gym",
  version: 1,
  canRename: true,
  rolesReady,
  emailCodes,
  branches: [
    { id: "br_1", name: "Main" },
    { id: "br_2", name: "North" },
  ],
  assignable: [
    { role: "org_head", roleName: "Organization Head", everywhere: true, branchIds: [] },
    { role: "reception", roleName: "Receptionist", everywhere: false, branchIds: ["br_1", "br_2"] },
  ],
  requireTwoStep: false,
  withoutTwoStep: 0,
  approveNewOwners: false,
  limits: [{ kind: "refund", currency: "INR", aboveMinor: 500_000 }],
  currencies: ["INR", "USD"],
  included: {
    assignments: { items: assignments, nextCursor: null },
    invitations: { items: [], nextCursor: null },
    unavailable: [],
  },
});
const writes = () =>
  apiFetch.mock.calls.filter(([, options]) => (options as ApiFetchOptions | undefined)?.method !== undefined);
const reads = () => apiFetch.mock.calls.filter(([, options]) => !(options as ApiFetchOptions | undefined)?.method);
const confirm = (button: string) => {
  fireEvent.change(screen.getByLabelText("Your current password"), { target: { value: "example-pass" } });
  fireEvent.click(screen.getByRole("button", { name: button }));
};

describe("Roles & assignments", () => {
  beforeEach(() => {
    rolesReady = true;
    emailCodes = true;
    waits = false;
    refreshSession.mockClear();
    apiFetch.mockReset();
    apiFetch.mockImplementation(async (path: string, options?: ApiFetchOptions) => {
      if (options?.method && waits) return { data: { approval: { id: "ap_1", kind: "owner" } } };
      if (options?.method)
        return {
          data: {
            token: "secret-token",
            invitation: { displayName: "Nisha", email: "nisha@example.com" },
          },
        };
      if (path.startsWith("/api/v1/users"))
        return {
          data: {
            items: [
              { id: "us_head", displayName: "Kavya Rao", email: "head@example.com", status: "active" },
              { id: "us_next", displayName: "Asha Nair", email: "next@example.com", status: "active" },
            ],
            nextCursor: null,
          },
        };
      if (path.startsWith("/api/v1/role-assignments")) return { data: { items: assignments, nextCursor: null } };
      if (path.startsWith("/api/v1/invitations")) return { data: { items: [], nextCursor: null } };
      return { data: organization() };
    });
  });
  afterEach(cleanup);

  it("opens with one request and shows changes only in Edit mode", async () => {
    open(<RolesScreen />);
    expect(await screen.findByText("Ishaan Verma")).toBeInTheDocument();
    expect(new Set(reads().map(([path]) => path))).toEqual(
      new Set(["/api/v1/organization?include=assignments,invitations"]),
    );
    expect(screen.queryByRole("button", { name: "End role" })).toBeNull();
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getAllByRole("button", { name: "End role" }), "not for one's own role").toHaveLength(1);
  });

  it("offers no change until a first Head is named", async () => {
    rolesReady = false;
    open(<RolesScreen />);
    expect(await screen.findByText(/No Organization Head has been named yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Give a role" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Invite a person" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("gives a role in a chosen branch, never to oneself", async () => {
    open(<RolesScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Give a role" }));
    const form = await screen.findByRole("dialog");
    fireEvent.click(await within(form).findByRole("radio", { name: /Asha Nair/ }));
    expect(within(form).queryByRole("radio", { name: /Kavya Rao/ })).toBeNull();
    fireEvent.change(within(form).getByLabelText("Works in"), { target: { value: "br_2" } });
    confirm("Give the role");
    expect(await screen.findByText("Asha Nair now has the Receptionist role.")).toBeInTheDocument();
    expect(writes()).toEqual([
      [
        "/api/v1/role-assignments",
        {
          method: "POST",
          body: { userId: "us_next", role: "reception", branchId: "br_2", currentPassword: "example-pass" },
        },
      ],
    ]);
  });

  it("hands over the Head role and then reads the session again", async () => {
    open(<RolesScreen />);
    fireEvent.click(await screen.findByRole("switch"));
    fireEvent.click(screen.getByRole("button", { name: "Hand over the Head role" }));
    const form = await screen.findByRole("dialog");
    fireEvent.click(await within(form).findByRole("radio", { name: /Asha Nair/ }));
    confirm("Hand over the role");
    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
    expect(writes()[0]![1]).toEqual({
      method: "POST",
      body: {
        userId: "us_next",
        role: "org_head",
        branchId: null,
        handOver: true,
        currentPassword: "example-pass",
      },
    });
  });

  it("sends only the permissions that changed", async () => {
    open(<RolesScreen />);
    fireEvent.click(await screen.findByRole("switch"));
    fireEvent.click(screen.getByRole("button", { name: "Permissions" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Approve refunds/ }));
    confirm("Save permissions");
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "/api/v1/role-assignments/ra_manager",
      {
        method: "PATCH",
        ifMatch: 3,
        body: { permissions: { "payments.refund": true }, currentPassword: "example-pass" },
      },
    ]);
  });

  it("sets limits for each kind in every currency, and a second person for new Owners", async () => {
    open(<RolesScreen />);
    expect(await screen.findByText(/^Refunds above/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(screen.getByRole("button", { name: "Change the safety rules" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /A second person approves a new Owner/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /^Expenses/ }));
    fireEvent.change(screen.getByLabelText("Your current password"), { target: { value: "example-pass" } });
    const save = screen.getByRole("button", { name: "Save the rules" });
    expect(save, "an amount is missing").toBeDisabled();
    const amount = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    amount("Refunds: one person alone up to (USD)", "60");
    amount("Expenses: one person alone up to (INR)", "2000");
    amount("Expenses: one person alone up to (USD)", "0");
    fireEvent.click(save);
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect((writes()[0]![1] as ApiFetchOptions).body).toMatchObject({
      requireTwoStep: false,
      approveNewOwners: true,
      limits: [
        { kind: "refund", currency: "INR", aboveMinor: 500_000 },
        { kind: "refund", currency: "USD", aboveMinor: 6_000 },
        { kind: "expense", currency: "INR", aboveMinor: 200_000 },
        { kind: "expense", currency: "USD", aboveMinor: 0 },
      ],
    });
  });

  it("says when an invitation waits for a second person, and shows no link", async () => {
    waits = true;
    open(<RolesScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Invite a person" }));
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: "Nisha" } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "nisha@example.com" } });
    confirm("Create the invitation");
    expect(await screen.findByText(/This role needs a second person/)).toBeInTheDocument();
    expect(screen.queryByText(/\/invitation#/)).toBeNull();
  });

  it("says that nobody new can join while email codes are not set up", async () => {
    emailCodes = false;
    open(<RolesScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Invite a person" }));
    expect(await screen.findByRole("note")).toHaveTextContent("only people who already have a login can accept");
  });

  it("shows a new invitation's link once, with the secret after the #", async () => {
    open(<RolesScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Invite a person" }));
    const role = await screen.findByRole("combobox", { name: "Role" });
    expect(within(role).queryByRole("option", { name: "Organization Head" })).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Nisha" } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "nisha@example.com" } });
    confirm("Create the invitation");
    expect(await screen.findByText(/\/invitation#secret-token$/)).toBeInTheDocument();
    expect(screen.getByText(/No email was sent/)).toBeInTheDocument();
  });
});
