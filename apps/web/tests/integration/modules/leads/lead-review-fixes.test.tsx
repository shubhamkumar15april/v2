// @vitest-environment jsdom
// Round 14 hands-on review fixes in server mode: Save lead confirms on the pipeline, and owner alerts are no
// longer re-read on every navigation.
import React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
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
let enrollFails = false;
let foundLeads: object[] = [];
let foundMembers: object[] = [];
const plan = {
  id: "pl_1",
  name: "Monthly",
  active: true,
  versions: [{ id: "pv_1", durationDays: 30, priceMinor: 150000, currency: "INR" }],
};
const apiFetch = vi.fn(async (path: string, init?: Init) => {
  calls.push({ path, method: init?.method ?? "GET", body: init?.body, ifMatch: init?.ifMatch });
  if (path === "/api/v1/leads" && init?.method === "POST") return { data: { id: "lead_77" } };
  if (path === "/api/v1/leads/lead_9" && init?.method === "PATCH") {
    leadEmail = (init.body as { email: string }).email;
    leadVersion += 1;
    return { data: {} };
  }
  if (path.startsWith("/api/v1/plans")) return { data: { items: [plan] } };
  if (path.startsWith("/api/v1/trainers")) return { data: { items: [] } };
  if (path === "/api/v1/enrollments") {
    if (enrollFails) throw new Error("offline");
    return {
      data: {
        member: { id: "mem_5", memberCode: "M-000005" },
        membership: { id: "ms_1", startDate: "2026-12-22", endDate: "2027-01-20" },
        invoice: { id: "inv_1", number: "INV-1", totalMinor: 150000, currency: "INR" },
      },
    };
  }
  if (path === "/api/v1/payments") return { data: { payment: { id: "pay_1" } } };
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
  if (path.startsWith("/api/v1/leads")) return { data: { items: foundLeads, nextCursor: null, funnel: {} } };
  if (path.startsWith("/api/v1/members")) return { data: { items: foundMembers, nextCursor: null } };
  if (path === "/api/v1/alerts") {
    return {
      data: {
        gymDay: "2026-12-22",
        currency: "INR",
        expiringPlans: { count: 0, windowDays: 14, items: [] },
        overdueDues: { count: 0, outstandingMinor: 0, items: [] },
        inactiveMembers: { count: 2, expired: 0, frozen: 0, noPlan: 2 },
        failedPayments: { count: 0, days: 7, items: [] },
        approvals: { count: 0, items: [] },
        cashShortages: { count: 0, days: 7, items: [] },
        accountSecurity: { count: 0, days: 2, items: [] },
        backgroundJobs: { count: 0, items: [] },
      },
    };
  }
  return { data: {} };
});

vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: () => ({
      authenticated: true,
      user: { id: "u_1", role: "owner", displayName: "Owner" },
      branchId: "br_1",
      branchCurrency: "INR",
      branchTimeZone: "Asia/Kolkata",
      branchClosed: false,
      branchesStatus: "ready",
      branches: [{ id: "br_1", name: "Main", isCurrent: true, timeZone: "Asia/Kolkata" }],
      apiFetch,
    }),
  });
});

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
import LeadNewScreen from "@/modules/leads/screens/lead-new-screen";
import EnrollPayScreen from "@/modules/members/screens/join/enroll-pay-flow";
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
    enrollFails = false;
    foundLeads = [];
    foundMembers = [];
  });

  afterEach(() => {
    cleanup();
    process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  const fillEnquiry = () => {
    fireEvent.change(screen.getByLabelText(/^First name/), { target: { value: "Kiran" } });
    fireEvent.change(screen.getByLabelText(/^Last name/), { target: { value: "Rao" } });
    fireEvent.change(screen.getByLabelText(/^Mobile number/), { target: { value: "+919812300099" } });
  };

  it("Save enquiry goes to the pipeline with the new lead's id, not its name", async () => {
    render(<LeadNewScreen />, { wrapper });
    // Only the quick note is asked for; the rest waits behind Add.
    expect(screen.getByLabelText("Fitness goal")).toBeVisible();
    expect(screen.getByLabelText("Email")).not.toBeVisible();
    expect(screen.getByLabelText("Email")).not.toBeRequired();
    fireEvent.click(screen.getByRole("button", { name: "Add Email and personal details" }));
    expect(screen.getByLabelText("Email")).toBeVisible();
    fillEnquiry();
    fireEvent.click(screen.getByRole("button", { name: "Save enquiry" }));
    await flush();

    expect(calls.find((c) => c.path === "/api/v1/leads" && c.method === "POST")?.body).toEqual({
      firstName: "Kiran",
      lastName: "Rao",
      phone: "+919812300099",
      email: null,
      source: "walk_in",
      followUpOn: null,
    });
    expect(pushMock).toHaveBeenCalledWith("/leads?created=lead_77");
  });

  it("Save and enroll saves the enquiry and carries on to Enroll and pay with that lead", async () => {
    render(<LeadNewScreen />, { wrapper });
    fillEnquiry();
    fireEvent.click(screen.getByRole("button", { name: "Save and enroll" }));
    await flush();
    expect(pushMock).toHaveBeenCalledWith("/members/new?leadId=lead_77");
  });

  it("the pipeline confirms a saved lead and links to it, one step below Members", async () => {
    searchParams = new URLSearchParams("created=lead_77");
    render(<LeadsScreen />, { wrapper });
    await flush();

    expect(screen.getByRole("status")).toHaveTextContent("Enquiry saved.");
    expect(screen.getByRole("link", { name: "Open enquiry" })).toHaveAttribute("href", "/leads/view?id=lead_77");
    expect(screen.getByRole("heading", { level: 1, name: "Members: Enquiries" })).toBeInTheDocument();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "Back to Members" })).toHaveAttribute("href", "/members");
  });

  it("shows no saved notice on a plain visit", async () => {
    render(<LeadsScreen />, { wrapper });
    await flush();
    expect(screen.queryByText(/Enquiry saved/)).not.toBeInTheDocument();
  });

  it("the lead page hands over to Enroll and pay without converting anything itself", async () => {
    searchParams = new URLSearchParams("id=lead_9");
    pathname = "/leads/view";
    render(<LeadDetailScreen />, { wrapper });
    await flush();
    expect(screen.getByRole("link", { name: "Enroll and pay" })).toHaveAttribute("href", "/members/new?leadId=lead_9");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  /** Opens Enroll and pay on the lead, adds the email it lacks and goes to Payment. */
  const enrollLeadToPayment = async () => {
    searchParams = new URLSearchParams("leadId=lead_9");
    pathname = "/members/new";
    render(<EnrollPayScreen />, { wrapper });
    await flush();
    expect(screen.getByText("Enquiry").nextElementSibling).toHaveTextContent("Kabir Rao");
    fireEvent.submit(screen.getByRole("button", { name: "Continue to Plan" }).closest("form")!);
    expect(screen.getByRole("alert")).toHaveTextContent("Add the member's email.");
    fireEvent.change(screen.getByLabelText(/^Member email/), { target: { value: "kabir@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to Plan" }));
    await flush();
    fireEvent.change(screen.getByLabelText(/^Start date/), { target: { value: "2026-12-22" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to Payment" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Paid another way/ }));
    fireEvent.change(screen.getByLabelText("How was it paid?"), { target: { value: "cash" } });
  };
  it("finds members and open enquiries with one search, leaving out enquiries that joined", async () => {
    const lead = { id: "lead_9", firstName: "Kabir", lastName: "Rao", phone: "+919812300015", convertedMemberId: null };
    foundLeads = [lead, { ...lead, id: "lead_8", firstName: "Joined", convertedMemberId: "mem_8" }];
    foundMembers = [
      { id: "mem_8", displayName: "Joined Rao", memberCode: "M-000008", phone: null, accessStatus: "active" },
    ];
    pathname = "/members/new";
    render(<EnrollPayScreen />, { wrapper });
    await flush();
    const searches = () => calls.filter((c) => /[?&]q=/.test(c.path)).map((c) => c.path.split("?")[0]);
    expect(searches()).toEqual([]);
    fireEvent.change(screen.getByLabelText("Search name or mobile number"), { target: { value: "rao" } });
    const list = await screen.findByRole("list", { name: "People found" });
    expect(searches()).toEqual(["/api/v1/members", "/api/v1/leads"]);
    expect(
      within(list)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual([expect.stringContaining("Joined Rao"), expect.stringContaining("Kabir Rao")]);
    fireEvent.click(within(list).getByRole("button", { name: /Kabir Rao.*Enquiry/ }));
    expect(await screen.findByLabelText(/^Member email/)).toBeInTheDocument();
  });
  const writes = () => calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`);

  it("enrolls a lead: nothing is written before Save, then email, conversion, plan and payment in order", async () => {
    await enrollLeadToPayment();
    expect(writes()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: /^Save and collect/ }));
    expect(await screen.findByText("Member enrolled")).toBeInTheDocument();
    expect(writes()).toEqual([
      "PATCH /api/v1/leads/lead_9",
      "POST /api/v1/leads/lead_9/convert",
      "POST /api/v1/enrollments",
      "POST /api/v1/payments",
    ]);
    expect(calls.find((c) => c.method === "PATCH")).toMatchObject({ ifMatch: 3, body: { email: "kabir@example.com" } });
    expect(calls.find((c) => c.path === "/api/v1/enrollments")?.body).toMatchObject({
      memberId: "mem_5",
      member: null,
      planVersionId: "pv_1",
    });
  });

  it("says the lead is a member when only the plan failed, and saves the plan on the next try", async () => {
    await enrollLeadToPayment();
    enrollFails = true;
    fireEvent.click(screen.getByRole("button", { name: /^Save and collect/ }));
    expect(await screen.findByText(/Kabir Rao is now a member, but the plan was not saved/)).toBeInTheDocument();
    enrollFails = false;
    fireEvent.click(screen.getByRole("button", { name: /^Save and collect/ }));
    expect(await screen.findByText("Member enrolled")).toBeInTheDocument();
    // The email is not sent twice.
    expect(writes().filter((w) => w.startsWith("PATCH"))).toHaveLength(1);
  });

  it("reads owner alerts once, not again on navigation, and again only on refresh", async () => {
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
    // Coming back to the window does not read what is under five minutes old (use-owner-alerts.test.tsx).
    expect(alertReads()).toBe(2);
  });
});
