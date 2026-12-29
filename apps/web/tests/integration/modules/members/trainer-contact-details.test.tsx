// @vitest-environment jsdom
// Trainers do not see a member's phone, email or profile notes. The API sends null; the screens must leave the lines out
// instead of saying the member has no phone. Every other role keeps them.
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let searchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/members",
  useSearchParams: () => searchParams,
}));

let role = "owner";
const contact = () =>
  role === "trainer"
    ? { phone: null, email: null, notes: null }
    : { phone: "+919812345678", email: "ravi@example.com", notes: "Pays late" };
const money = () => (role === "trainer" ? {} : { outstandingMinor: 50000, unallocatedMinor: 0 });
const summary = () => ({
  id: "mem_1",
  memberCode: "M-000001",
  displayName: "Ravi Kumar",
  phone: contact().phone,
  accessStatus: "active",
  version: 1,
  membershipEndsOn: "2027-01-31",
  trainerName: "Asha",
  outstandingMinor: role === "trainer" ? null : 50000,
});
const detail = () => ({
  id: "mem_1",
  memberCode: "M-000001",
  firstName: "Ravi",
  lastName: "Kumar",
  ...contact(),
  ...money(),
  status: "active",
  accessStatus: "active",
  currency: "INR",
  version: 1,
  memberships: [],
  trainerHistory: [],
  recentAttendance: [],
  upcomingBookings: [],
});
const apiFetch = vi.fn(async (path: string) => {
  if (path.startsWith("/api/v1/members?")) return { data: { items: [summary()], nextCursor: null } };
  if (path.startsWith("/api/v1/members/mem_1?include="))
    return {
      data: {
        ...detail(),
        included: { trainers: null, plans: null, biometrics: null, biometricMappings: null, unavailable: [] },
      },
    };
  if (path === "/api/v1/members/mem_1") return { data: detail() };
  return { data: { items: [], nextCursor: null } };
});
const stableFetch = (path: string) => apiFetch(path);
vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: () => ({
      branchId: "br_1",
      branches: [],
      authenticated: true,
      apiFetch: stableFetch,
      user: { id: "u_1", role },
    }),
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { ThemeProvider } from "@/shared/theme/theme-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { MemberCombobox } from "@/modules/members/components/member-combobox";
import { ServerMemberDetailView } from "@/modules/members/screens/member-detail/server-view";
import { ServerMembersContent } from "@/modules/members/screens/members/server-view";
import { memberSubtitle } from "@/modules/members/lib/contact-details";

const show = (node: React.ReactNode) =>
  render(
    <ThemeProvider>
      <DemoStoreProvider>
        <CustomizationProvider>{node}</CustomizationProvider>
      </DemoStoreProvider>
    </ThemeProvider>,
  );

describe("a member's contact details by role", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    searchParams = new URLSearchParams();
    if (typeof window.matchMedia !== "function") {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: (media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
      });
    }
    apiFetch.mockClear();
  });

  afterEach(() => {
    cleanup();
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it.each([
    ["owner", true],
    ["manager", true],
    ["reception", true],
    ["trainer", false],
  ])("in the member list and quick view, for %s", async (current, visible) => {
    role = current;
    searchParams = new URLSearchParams("preview=mem_1");
    show(<ServerMembersContent />);

    const panel = within(await screen.findByRole("dialog", { name: "Ravi Kumar" }));
    await panel.findByText("Access status");
    expect(panel.queryAllByText("Phone")).toHaveLength(visible ? 1 : 0);
    expect(panel.queryAllByText("Email")).toHaveLength(visible ? 1 : 0);
    expect(panel.queryAllByText("Outstanding balance")).toHaveLength(visible ? 1 : 0);

    // The open panel hides the page behind it from assistive technology, so read the document text.
    const text = document.body.textContent ?? "";
    expect(text).toContain("M-000001");
    expect(text.includes("+919812345678")).toBe(visible);
    expect(text).not.toMatch(/No phone|NaN/);
    expect(text).toContain("31 Jan 2027Asha");
    expect(text.includes("Balance: ₹500.00")).toBe(visible);
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Search members"]')!.placeholder).toBe(
      visible ? "Search name, phone, email, or code (e.g. M-000001)..." : "Search name or code (e.g. M-000001)...",
    );
  });

  it.each([
    ["reception", "M-000001 · +919812345678 · ravi@example.com"],
    ["trainer", "M-000001"],
  ])("in the profile heading, for %s", async (current, subtitle) => {
    role = current;
    show(<ServerMemberDetailView id="mem_1" />);
    expect(await screen.findByText(subtitle)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/No phone|No email/);
  });

  it.each([
    ["reception", "Search by name, code (M-000001), or phone…"],
    ["trainer", "Search by name or code (M-000001)…"],
  ])("in the member picker's hint, for %s", (current, placeholder) => {
    role = current;
    show(<MemberCombobox id="pick" label="Member" value="" onChange={() => undefined} />);
    fireEvent.focus(screen.getByLabelText("Member"));
    expect(screen.getByLabelText("Member")).toHaveAttribute("placeholder", placeholder);
  });

  it("still tells the desk when a member has no phone or email", () => {
    const member = { memberCode: "M-000002", phone: null, email: null };
    expect(memberSubtitle(member, true)).toBe("M-000002 · No phone · No email");
    expect(memberSubtitle(member, false)).toBe("M-000002");
  });
});
