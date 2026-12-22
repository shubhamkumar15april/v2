// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

let pathname = "/members";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

import { ATTENDANCE_MENU, MEMBERS_MENU, SETTINGS_MENU } from "@/shared/navigation/nav-config";
import { SecondaryNav } from "@/shared/navigation/secondary-nav";
import { PageHeader } from "@/shared/layout/page-header";

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("SecondaryNav", () => {
  it("renders destinations and quick actions as links with exactly one current entry", () => {
    pathname = "/members";
    render(<SecondaryNav menu={MEMBERS_MENU} basePath="/members" audience={{ role: "owner", demo: false }} />);
    const nav = screen.getByRole("navigation", { name: "Members menu" });
    const links = within(nav).getAllByRole("link");
    expect(links.length).toBe(7);
    expect(links.filter((link) => link.hasAttribute("aria-current"))).toHaveLength(1);
    expect(within(nav).getByRole("link", { name: "Directory" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("group", { name: "Members" })).toBeInTheDocument();
    expect(within(nav).getByRole("group", { name: "Quick actions" })).toBeInTheDocument();
  });

  it("follows the tab the page is on", () => {
    pathname = "/members";
    render(
      <SecondaryNav menu={MEMBERS_MENU} basePath="/members" audience={{ role: "owner", demo: false }} tab="issues" />,
    );
    expect(screen.getByRole("link", { name: "Needs attention" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Directory" })).not.toHaveAttribute("aria-current");
  });

  it("collapses with a labelled toggle that controls the menu, and keeps names for icon-only links", () => {
    pathname = "/settings/branch";
    render(<SecondaryNav menu={SETTINGS_MENU} basePath="/settings" audience={{ role: "owner", demo: false }} />);
    const toggle = screen.getByRole("button", { name: "Collapse settings menu" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const nav = screen.getByRole("navigation", { name: "Settings menu" });
    expect(toggle).toHaveAttribute("aria-controls", nav.id);
    fireEvent.click(toggle);
    const expand = screen.getByRole("button", { name: "Expand settings menu" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(within(nav).getByRole("link", { name: "Branch & policies" })).toHaveAttribute("aria-current", "page");
  });

  it("filters entries without losing the current page", () => {
    pathname = "/members";
    render(
      <SecondaryNav
        menu={MEMBERS_MENU}
        basePath="/members"
        audience={{ role: "owner", demo: false }}
        filterLabel="Filter member tools"
      />,
    );
    fireEvent.change(screen.getByLabelText("Filter member tools"), { target: { value: "csv" } });
    const nav = screen.getByRole("navigation", { name: "Members menu" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Import CSV"]);
    fireEvent.change(screen.getByLabelText("Filter member tools"), { target: { value: "zzz" } });
    expect(within(nav).getByText("Nothing matches.")).toBeInTheDocument();
  });

  it("uses in-page anchors on Attendance and tracks the hash", () => {
    pathname = "/attendance";
    render(<SecondaryNav menu={ATTENDANCE_MENU} basePath="/attendance" audience={{ role: "owner", demo: false }} />);
    expect(screen.getByRole("link", { name: "Occupancy" })).toHaveAttribute("aria-current", "location");
    expect(screen.getByRole("link", { name: "Check-in" })).toHaveAttribute("href", "#check-in");
    act(() => {
      window.location.hash = "#activity-log";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(screen.getByRole("link", { name: "Activity log" })).toHaveAttribute("aria-current", "location");
    expect(screen.getByRole("link", { name: "Occupancy" })).not.toHaveAttribute("aria-current");
  });
});

describe("SecondaryNav in Demo Mode", () => {
  it("starts Attendance at the first section the viewer can see", () => {
    pathname = "/attendance";
    render(<SecondaryNav menu={ATTENDANCE_MENU} basePath="/attendance" audience={{ role: "owner", demo: true }} />);
    expect(screen.queryByRole("link", { name: "Occupancy" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check-in" })).toHaveAttribute("aria-current", "location");
  });
});

describe("PageHeader Back", () => {
  it("is one link named after where it goes", () => {
    render(<PageHeader title="Invoice" backHref="/billing" />);
    const back = screen.getByRole("link", { name: "Back to Payments & invoices" });
    expect(back).toHaveAttribute("href", "/billing");
    expect(back).toHaveTextContent("Payments & invoices");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("says Back beside breadcrumbs, which already name the parent", () => {
    render(
      <PageHeader
        title="Add member"
        backHref="/members"
        breadcrumbs={[{ label: "Members", href: "/members" }, { label: "Add member" }]}
      />,
    );
    expect(screen.getByRole("link", { name: "Back to Members" })).toHaveTextContent("Back");
  });

  it("runs a custom handler as a button", () => {
    const onBack = vi.fn();
    render(<PageHeader title="Step" backHref="/members" onBack={onBack} />);
    fireEvent.click(screen.getByRole("button", { name: "Back to Members" }));
    expect(onBack).toHaveBeenCalledOnce();
  });
});
