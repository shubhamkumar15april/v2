// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const pushMock = vi.fn();
const backMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: pushMock, back: backMock }),
  usePathname: () => "/members",
  useSearchParams: () => new URLSearchParams(),
}));

import { SessionProvider } from "@/shared/auth/session-context";
import { DemoStoreProvider } from "@/demo/demo-store";
import { ThemeProvider } from "@/shared/theme/theme-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { MemberAddWorkspace } from "@/modules/members/components/member-add-workspace";
import MembersPage from "@/modules/members/screens/members-screen";

describe("Members Workspace Hub & Live Duplicate Check", () => {
  const originalEnv = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    pushMock.mockReset();
    backMock.mockReset();
    if (typeof window.matchMedia !== "function") {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      });
    }
  });

  afterEach(() => {
    cleanup();
    process.env.NEXT_PUBLIC_FORGE_MODE = originalEnv;
  });

  it("displays typed member name immediately in the bottom duplicate check and flags matching existing members", () => {
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <MemberAddWorkspace />
        </DemoStoreProvider>
      </SessionProvider>,
    );

    // The duplicate panel stays hidden until something typed matches an existing member.
    expect(screen.queryByText("Live duplication check")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^First name/), {
      target: { value: "Rohan" },
    });

    expect(screen.getByText("Live duplication check")).toBeInTheDocument();

    expect(screen.getByText(/Draft name:/i)).toBeInTheDocument();
    expect(screen.getByText("Rohan", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("Rohan Deshmukh")).toBeInTheDocument();
    expect(screen.getByText("Matching name")).toBeInTheDocument();
  });

  it("requires a mobile number and email before creating a member", () => {
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <MemberAddWorkspace />
        </DemoStoreProvider>
      </SessionProvider>,
    );

    expect(screen.getByLabelText(/^Mobile number/)).toBeRequired();
    expect(screen.getByLabelText(/^Email/)).toBeRequired();
    fireEvent.change(screen.getByLabelText(/^First name/), { target: { value: "Neha" } });
    fireEvent.change(screen.getByLabelText(/^Last name/), { target: { value: "Iyer" } });
    fireEvent.submit(screen.getByRole("button", { name: "Create member" }).closest("form")!);
    expect(screen.getByRole("alert")).toHaveTextContent("Mobile number and email are required.");
  });

  it("renders the shared Members menu: destinations, quick actions, no links into other modules", () => {
    render(
      <ThemeProvider>
        <SessionProvider>
          <DemoStoreProvider>
            <CustomizationProvider>
              <MembersPage />
            </CustomizationProvider>
          </DemoStoreProvider>
        </SessionProvider>
      </ThemeProvider>,
    );

    const rail = screen.getByRole("navigation", { name: "Members menu" });
    expect(screen.getByLabelText("Filter member tools")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Collapse members menu" })).toHaveAttribute("aria-expanded", "true");
    expect(within(rail).getByRole("link", { name: "Directory" })).toHaveAttribute("aria-current", "page");
    expect(within(rail).getByRole("link", { name: "Add member" })).toHaveAttribute("href", "/members/new");
    // One flow adds and enrolls members: no separate join-flow entry competes with Add member.
    expect(within(rail).queryByRole("link", { name: "Enroll & collect" })).not.toBeInTheDocument();
    expect(within(rail).getByRole("link", { name: "Inactive members" })).toHaveAttribute("href", "/members/inactive");
    expect(within(rail).getByRole("link", { name: "Member balance" })).toBeInTheDocument();
    expect(within(rail).getByRole("link", { name: /^Needs attention/ })).toBeInTheDocument();
    expect(within(rail).getByRole("group", { name: "Quick actions" })).toBeInTheDocument();
    // Pages owned by other modules are reached from the primary sidebar, not duplicated here.
    for (const other of ["Payments & invoices", "Attendance", "Renewals", "Membership plans", "Complaints"]) {
      expect(within(rail).queryByText(other)).not.toBeInTheDocument();
    }
    // The rail is the only place these shortcuts appear (no duplicate tile grid).
    expect(within(rail).getAllByRole("link", { name: "Add member" })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: "Rohan Deshmukh" }).length).toBeGreaterThanOrEqual(1);
  }, 15_000);

  it("offers Create & enroll on Add member and hands the new member to enrollment", () => {
    const onCreated = vi.fn();
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <MemberAddWorkspace onCreated={onCreated} />
        </DemoStoreProvider>
      </SessionProvider>,
    );
    fireEvent.change(screen.getByLabelText(/^First name/), { target: { value: "Neha" } });
    fireEvent.change(screen.getByLabelText(/^Last name/), { target: { value: "Iyer" } });
    fireEvent.change(screen.getByLabelText(/^Mobile number/), { target: { value: "+919812300088" } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "neha@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Create & enroll" }));
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ displayName: "Neha Iyer" }), "enroll");
  });

  it("adds a lead from the Add member form in Server Mode", () => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <MemberAddWorkspace initialKind="lead" />
        </DemoStoreProvider>
      </SessionProvider>,
    );
    expect(screen.getByRole("button", { name: "Lead (enquiry)" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Lead details")).toBeInTheDocument();
    expect(screen.getByLabelText("Source")).toBeInTheDocument();
    expect(screen.getByLabelText("Follow-up date")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Email/)).not.toBeRequired();
    expect(screen.getByRole("button", { name: "Save lead" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create & enroll" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Member" }));
    expect(screen.getByText("Member details")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Email/)).toBeRequired();
    expect(screen.getByRole("button", { name: "Create & enroll" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Source")).not.toBeInTheDocument();
  });

  it("hides the lead switch in Demo Mode, where leads are server only", () => {
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <MemberAddWorkspace initialKind="lead" />
        </DemoStoreProvider>
      </SessionProvider>,
    );
    expect(screen.queryByRole("button", { name: "Lead (enquiry)" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create & enroll" })).toBeInTheDocument();
  });

  it("keeps DemoStoreProvider empty and skips demo sessionStorage writes in Server Mode", () => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    window.sessionStorage.clear();
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <MemberAddWorkspace />
        </DemoStoreProvider>
      </SessionProvider>,
    );
    expect(screen.queryByText(/Member Record Guidelines/i)).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem("forge.demo.state.v1")).toBeNull();
  });
});
