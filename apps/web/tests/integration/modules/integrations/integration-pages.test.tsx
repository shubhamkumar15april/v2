// @vitest-environment jsdom
// Messages and door punches: each does its own job on the page where the work happens.
import React from "react";
import { cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 20_000 });
configure({ asyncUtilTimeout: 5_000 });

let role = "owner";
let answers: Record<string, unknown> = {};
const apiFetch = vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
  const key = Object.keys(answers)
    .filter((prefix) => path.startsWith(`/api/v1${prefix}`))
    .sort((a, b) => b.length - a.length)[0];
  if (key === undefined) throw new Error(`No answer for ${options?.method ?? "GET"} ${path}`);
  return { data: answers[key], etag: null };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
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
    useSession: () => ({ user: { id: "usr_1", role }, authenticated: true, branchId: "br_1", branches, apiFetch }),
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { MessagesScreen } from "@/modules/integrations";
import { DoorPunchesScreen } from "@/modules/biometrics";

const show = (ui: React.ReactNode) => render(<DemoStoreProvider>{ui}</DemoStoreProvider>);
const connector = (category: string, extra: object = {}) => ({
  category,
  provider: "webhook",
  endpointUrl: "https://relay.example.com",
  secretMask: "abc…xyz",
  config: {},
  enabled: true,
  lastVerifiedAt: null,
  lastError: null,
  version: 1,
  updatedAt: "2026-12-01T00:00:00Z",
  ...extra,
});
const connectors = (items: unknown[], extra: object = {}) => ({ items, reminders: [], paymentEvents: [], ...extra });
const calls = (method: string, part: string) =>
  apiFetch.mock.calls.filter(([path, o]) => (o?.method ?? "GET") === method && path.includes(part));

beforeEach(() => {
  role = "owner";
  answers = {};
  apiFetch.mockClear();
});
afterEach(() => cleanup());

describe("Messages", () => {
  const message = {
    id: "rem_1",
    memberId: "mem_1",
    memberCode: "M-1",
    memberName: "Asha Rao",
    channel: "sms",
    templateKey: "invoice_overdue",
    status: "failed",
    attemptCount: 5,
    maxAttempts: 5,
    lastError: "Unknown sender",
    createdAt: "2026-12-20T10:00:00Z",
    sentAt: null,
  };

  it("reports failures and opted-out members after sending, and why each message failed", async () => {
    answers["/integrations/providers"] = connectors([connector("messaging")], { reminders: [message] });
    answers["/integrations/reminders/dispatch"] = { processed: 2, sent: 1, retried: 0, failed: 1, skipped: 1 };
    show(<MessagesScreen />);
    expect(await screen.findByText("Unknown sender")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send due messages" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("1 sent, 1 failed for good, 1 not sent because the member opted out");
  });

  it("lets the Owner choose custom sending hours, or any time again", async () => {
    answers["/integrations/providers"] = connectors([connector("messaging", { config: { kept: 1 } })]);
    answers["/integrations/providers/messaging"] = { item: connector("messaging") };
    show(<MessagesScreen />);
    expect(await screen.findByText(/every five minutes, at any time of day/)).toBeInTheDocument();
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("When messages go out"), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "10:00" } });
    fireEvent.change(screen.getByLabelText("Until"), { target: { value: "10:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The start and end of the sending hours must differ.")).toBeInTheDocument();
    expect(calls("PUT", "/messaging")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Until"), { target: { value: "20:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("PUT", "/messaging")).toHaveLength(1));
    expect(calls("PUT", "/messaging")[0]![1]!.body).toMatchObject({
      config: { kept: 1, sendFrom: "10:00", sendTo: "20:00" },
    });
    cleanup();

    apiFetch.mockClear();
    answers["/integrations/providers"] = connectors([
      connector("messaging", { config: { sendFrom: "10:00", sendTo: "20:00" } }),
    ]);
    show(<MessagesScreen />);
    expect(await screen.findByText(/between 10:00 am and 8:00 pm/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("When messages go out"), { target: { value: "any" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("PUT", "/messaging")).toHaveLength(1));
    expect(calls("PUT", "/messaging")[0]![1]!.body).toMatchObject({ config: { sendFrom: null, sendTo: null } });
  });

  it("does not offer sending while the gateway is off", async () => {
    answers["/integrations/providers"] = connectors([]);
    show(<MessagesScreen />);
    expect(await screen.findByRole("button", { name: "Send due messages" })).toBeDisabled();
  });
});

describe("Door punches", () => {
  const punch = (id: string, memberId: string | null) => ({
    id,
    deviceSerial: "SN1",
    deviceName: "Front door",
    externalUserId: "77",
    punchTimeRaw: "2026-12-20 10:00:00",
    memberId,
    memberName: memberId ? "Asha Rao" : null,
    memberCode: memberId ? "M-1" : null,
    ingestStatus: memberId ? "clock_skew_review" : "unmapped",
    verifyMode: null,
  });

  it("lets Reception admit a known member without sending a link change, and not link unknown people", async () => {
    role = "reception";
    answers["/integrations/biometrics/punches"] = { items: [punch("bp_1", "mem_1"), punch("bp_2", null)] };
    show(<DoorPunchesScreen />);
    expect(await screen.findByText(/Ask an Owner or Manager to link them/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fetch punches" })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Admit" })[0]!);
    await waitFor(() => expect(calls("POST", "/punches/bp_1/resolve")).toHaveLength(1));
    // A memberId here means "link this device user", which the server refuses for Reception.
    expect(calls("POST", "/punches/bp_1/resolve")[0]![1]!.body).toEqual({ action: "assign_and_admit" });
    // The gateway settings are Owner and Manager only.
    expect(apiFetch.mock.calls.some(([path]) => path === "/api/v1/integrations/biometrics")).toBe(false);
  });
});
