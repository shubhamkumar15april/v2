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
import { DemoStoreProvider, useDemoStore } from "@/demo/demo-store";
import type { Role } from "@/demo/types";
import { ThemeProvider } from "@/shared/theme/theme-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import EnrollPayScreen from "@/modules/members/screens/join/enroll-pay-flow";
import MembersPage from "@/modules/members/screens/members-screen";

/** The Member step starts with a search; this opens the form for someone who is not there yet. */
const addNewMember = () => fireEvent.click(screen.getByRole("button", { name: "Add new member" }));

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

  it("shows existing members who look like the person being typed", () => {
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <EnrollPayScreen />
        </DemoStoreProvider>
      </SessionProvider>,
    );

    addNewMember();
    // The panel stays hidden until something typed matches an existing member.
    expect(screen.queryByText("Already a member?")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^First name/), {
      target: { value: "Rohan" },
    });

    expect(screen.getByText("Already a member?")).toBeInTheDocument();
    expect(screen.getByText("Rohan Deshmukh")).toBeInTheDocument();
    expect(screen.getByText("Matching name")).toBeInTheDocument();

    // Picking one replaces the form with that person.
    fireEvent.click(screen.getAllByRole("button", { name: "Enroll this member" })[0]!);
    expect(screen.queryByLabelText(/^First name/)).not.toBeInTheDocument();
    expect(screen.getByText("Name").nextElementSibling).toHaveTextContent("Rohan Deshmukh");
    // An existing member is already saved, so there is nothing to save without a plan.
    expect(screen.queryByRole("button", { name: "Save member only" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Choose someone else" }));
    expect(screen.getByLabelText("Search name or mobile number")).toHaveFocus();
  }, 15_000);

  it("leaves contact details out of a trainer's member list, search and quick view", () => {
    const asRole = (role: Role) => {
      const Switch = () => {
        const { setActiveRole } = useDemoStore();
        return (
          <button type="button" onClick={() => setActiveRole(role)}>
            Become {role}
          </button>
        );
      };
      const view = render(
        <SessionProvider>
          <ThemeProvider>
            <DemoStoreProvider>
              <CustomizationProvider>
                <Switch />
                <MembersPage />
              </CustomizationProvider>
            </DemoStoreProvider>
          </ThemeProvider>
        </SessionProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: `Become ${role}` }));
      return view;
    };

    asRole("reception");
    expect(screen.getByLabelText("Search members")).toHaveAttribute(
      "placeholder",
      expect.stringContaining("phone, email"),
    );
    const table = screen.getByRole("region", { name: "Members table" });
    expect(table.textContent).toMatch(/\+91/);
    cleanup();

    asRole("trainer");
    expect(screen.getByLabelText("Search members")).toHaveAttribute(
      "placeholder",
      "Search name or code (e.g. M-000001)...",
    );
    const trainerTable = screen.getByRole("region", { name: "Members table" });
    expect(trainerTable.textContent).not.toMatch(/\+91|No phone/);
    expect(within(trainerTable).getAllByRole("link").length).toBeGreaterThan(0);
    // Renders the whole directory twice (about 2 s alone), which passes 5 s when the full suite keeps the machine busy.
  }, 20_000);

  it("requires a mobile number and email before creating a member", () => {
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <EnrollPayScreen />
        </DemoStoreProvider>
      </SessionProvider>,
    );

    addNewMember();
    expect(screen.getByLabelText(/^Mobile number/)).toBeRequired();
    expect(screen.getByLabelText(/^Email/)).toBeRequired();
    fireEvent.change(screen.getByLabelText(/^First name/), { target: { value: "Neha" } });
    fireEvent.change(screen.getByLabelText(/^Last name/), { target: { value: "Iyer" } });
    fireEvent.submit(screen.getByRole("button", { name: "Continue to Plan" }).closest("form")!);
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
    expect(within(rail).getByRole("link", { name: "Directory" })).toHaveAttribute("aria-current", "page");
    // Enroll and pay is a button, never a destination of the menu.
    expect(within(rail).queryByRole("link", { name: "Enroll and pay" })).not.toBeInTheDocument();
    expect(within(rail).getByRole("link", { name: "Member accounts" })).toBeInTheDocument();
    expect(within(rail).getByRole("link", { name: /^Issues/ })).toBeInTheDocument();
    // Inactive members are a group in the status dropdown, not a menu entry or a second view.
    expect(within(rail).queryByRole("link", { name: "Inactive members" })).not.toBeInTheDocument();
    const inactive = within(screen.getByLabelText("Filter by status")).getByRole("group", { name: "Inactive members" });
    expect(
      within(inactive)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["All inactive members", "Plan expired", "Frozen", "No plan", "Not visiting", "Left the gym"]);
    expect(within(rail).getByRole("link", { name: "Membership plans" })).toHaveAttribute("href", "/plans");
    // Pages owned by other modules are reached from the primary sidebar, not duplicated here.
    for (const other of ["Payments & invoices", "Attendance", "Renewals", "Complaints"]) {
      expect(within(rail).queryByText(other)).not.toBeInTheDocument();
    }
    // Enroll and pay is a button, never a destination of the menu.
    expect(within(rail).queryByRole("link", { name: "Enroll and pay" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Rohan Deshmukh" }).length).toBeGreaterThanOrEqual(1);
  }, 15_000);

  it("finds a member with one search, and carries the search into the form when nobody is found", () => {
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <EnrollPayScreen />
        </DemoStoreProvider>
      </SessionProvider>,
    );
    const search = screen.getByLabelText("Search name or mobile number");
    fireEvent.change(search, { target: { value: "rohan" } });
    const found = screen.getByRole("list", { name: "People found" });
    fireEvent.click(within(found).getByRole("button", { name: /Rohan Deshmukh/ }));
    expect(screen.getByText("Name").nextElementSibling).toHaveTextContent("Rohan Deshmukh");
    fireEvent.click(screen.getByRole("button", { name: "Choose someone else" }));

    const again = screen.getByLabelText("Search name or mobile number");
    fireEvent.change(again, { target: { value: "Zubin Qazi" } });
    expect(screen.getByText("Nobody found. Add them as a new member.")).toBeInTheDocument();
    fireEvent.keyDown(again, { key: "Enter" });
    expect(screen.getByLabelText(/^First name/)).toHaveValue("Zubin");
    expect(screen.getByLabelText(/^First name/)).toHaveFocus();
    expect(screen.getByLabelText(/^Last name/)).toHaveValue("Qazi");
  });

  it("keeps DemoStoreProvider empty and skips demo sessionStorage writes in Server Mode", () => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    window.sessionStorage.clear();
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <EnrollPayScreen />
        </DemoStoreProvider>
      </SessionProvider>,
    );
    expect(screen.queryByText(/Member Record Guidelines/i)).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem("forge.demo.state.v1")).toBeNull();
  });
});
