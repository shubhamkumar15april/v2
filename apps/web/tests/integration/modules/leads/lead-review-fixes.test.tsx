// @vitest-environment jsdom
// Round 14 hands-on review fixes in server mode: Save lead confirms on the pipeline, and owner alerts are no
// longer re-read on every navigation.
import React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.fn();
let searchParams = new URLSearchParams();
let pathname = "/leads";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: pushMock, back: vi.fn() }),
  usePathname: () => pathname,
  useSearchParams: () => searchParams,
}));

type Call = { path: string; method: string; body?: unknown };
type Init = { method?: string; body?: unknown; ifMatch?: string | number };
const calls: (Call & { ifMatch?: string | number })[] = [];
let leadEmail: string | null = null;
let leadVersion = 3;
const apiFetch = vi.fn(async (path: string, init?: Init) => {
  calls.push({ path, method: init?.method ?? "GET", body: init?.body, ifMatch: init?.ifMatch });
  if (path === "/api/v1/leads" && init?.method === "POST") return { data: { id: "lead_77" } };
  if (path === "/api/v1/leads/lead_9" && init?.method === "PATCH") {
    leadEmail = (init.body as { email: string }).email;
    leadVersion += 1;
    return { data: {} };
  }
  if (path === "/api/v1/leads/lead_9/convert") return { data: { memberId: "mem_5", linkedExisting: false } };
  if (path === "/api/v1/leads/lead_9") {
    return {
      data: {
        id: "lead_9",
        firstName: "Kabir",
        lastName: "Rao",
        phone: "+919812300015",
        email: leadEmail,
        source: "walk_in",
        stage: "new",
        version: leadVersion,
        convertedMemberId: null,
        matchingExistingMembers: [],
        activities: [],
      },
    };
  }
  if (path.startsWith("/api/v1/leads")) return { data: { items: [], nextCursor: null, funnel: {} } };
  if (path.startsWith("/api/v1/members")) return { data: { items: [], nextCursor: null } };
  if (path === "/api/v1/alerts") {
    return {
      data: {
        gymDay: "2026-12-22",
        currency: "INR",
        expiringPlans: { count: 0, windowDays: 14, items: [] },
        overdueDues: { count: 0, outstandingMinor: 0, items: [] },
        inactiveMembers: { count: 2, expired: 0, frozen: 0, noPlan: 2 },
        failedPayments: { count: 0, days: 7, items: [] },
      },
    };
  }
  return { data: {} };
});

vi.mock("@/shared/auth/session-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
  useSession: () => ({
    authenticated: true,
    user: { id: "u_1", role: "owner", displayName: "Owner" },
    branchId: "br_1",
    branches: [{ id: "br_1", name: "Main", isCurrent: true, timeZone: "Asia/Kolkata" }],
    apiFetch,
  }),
}));

vi.mock("@/shared/customization/preferences", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/customization/preferences")>();
  const prefs = actual.normalizePreferences({});
  return {
    ...actual,
    useCustomization: () => ({
      prefs,
      branchDefaults: null,
      updateSectionView: vi.fn(),
      resetSectionView: vi.fn(),
      saveAsBranchDefaults: vi.fn(),
      savingBranchDefaults: false,
    }),
  };
});

import LeadsScreen from "@/modules/leads/screens/leads-screen";
import LeadDetailScreen from "@/modules/leads/screens/lead-detail-screen";
import { MemberAddWorkspace } from "@/modules/members/components/member-add-workspace";
import { useOwnerAlerts } from "@/shared/layout/use-owner-alerts";
import { DemoStoreProvider } from "@/demo/demo-store";

const wrapper = ({ children }: { children: React.ReactNode }) => <DemoStoreProvider>{children}</DemoStoreProvider>;

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

describe("review fixes (server mode)", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    pushMock.mockReset();
    apiFetch.mockClear();
    calls.length = 0;
    searchParams = new URLSearchParams();
    pathname = "/leads";
    leadEmail = null;
    leadVersion = 3;
  });

  afterEach(() => {
    cleanup();
    process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("Save lead goes to the pipeline with the new lead's id, not its name", async () => {
    render(<MemberAddWorkspace initialKind="lead" />, { wrapper });
    fireEvent.change(screen.getByLabelText(/^First name/), { target: { value: "Kiran" } });
    fireEvent.change(screen.getByLabelText(/^Last name/), { target: { value: "Rao" } });
    fireEvent.change(screen.getByLabelText(/^Mobile number/), { target: { value: "+919812300099" } });
    fireEvent.click(screen.getByRole("button", { name: "Save lead" }));
    await flush();

    expect(calls.some((c) => c.path === "/api/v1/leads" && c.method === "POST")).toBe(true);
    expect(pushMock).toHaveBeenCalledWith("/leads?created=lead_77");
  });

  it("the pipeline confirms a saved lead and links to it, under Members › Leads", async () => {
    searchParams = new URLSearchParams("created=lead_77");
    render(<LeadsScreen />, { wrapper });
    await flush();

    expect(screen.getByRole("status")).toHaveTextContent("Lead saved.");
    expect(screen.getByRole("link", { name: "Open lead" })).toHaveAttribute("href", "/leads/view?id=lead_77");
    const crumbs = screen.getByRole("navigation", { name: /breadcrumb/i });
    expect(crumbs).toHaveTextContent("Members");
    expect(crumbs).toHaveTextContent("Leads");
  });

  it("shows no saved notice on a plain visit", async () => {
    render(<LeadsScreen />, { wrapper });
    await flush();
    expect(screen.queryByText("Lead saved.")).not.toBeInTheDocument();
  });

  it("asks for an email before converting a lead without one, saves it to the lead, then converts", async () => {
    searchParams = new URLSearchParams("id=lead_9");
    pathname = "/leads/view";
    render(<LeadDetailScreen />, { wrapper });
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Convert & enroll" }));
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("Add the member's email to convert this lead.");
    expect(calls.some((c) => c.path.endsWith("/convert"))).toBe(false);

    fireEvent.change(screen.getByLabelText(/^Member email/), { target: { value: "kabir@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Convert & enroll" }));
    await flush();
    await flush();

    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch).toMatchObject({ path: "/api/v1/leads/lead_9", ifMatch: 3, body: { email: "kabir@example.com" } });
    const order = calls.map((c) => `${c.method} ${c.path}`);
    expect(order.indexOf("PATCH /api/v1/leads/lead_9")).toBeLessThan(
      order.indexOf("POST /api/v1/leads/lead_9/convert"),
    );
    expect(pushMock).toHaveBeenCalledWith("/members/new?memberId=mem_5&leadId=lead_9");
  });

  it("reads owner alerts once, not again on navigation, and again on refresh or window focus", async () => {
    const alertReads = () => calls.filter((c) => c.path === "/api/v1/alerts").length;
    const { result, rerender } = renderHook(() => useOwnerAlerts(), { wrapper });
    await flush();
    expect(alertReads()).toBe(1);
    expect(result.current.lines.map((l) => l.kind)).toEqual(["inactiveMembers"]);

    pathname = "/members";
    rerender();
    await flush();
    expect(alertReads()).toBe(1);

    act(() => result.current.refresh());
    await flush();
    expect(alertReads()).toBe(2);

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await flush();
    expect(alertReads()).toBe(3);
  });
});
