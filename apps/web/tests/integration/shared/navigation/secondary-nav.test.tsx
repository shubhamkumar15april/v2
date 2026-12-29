// @vitest-environment jsdom
import { audienceOf } from "../../../support/permissions";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

let pathname = "/members";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

import { stubMenuLayout } from "../../../support/menu-layout";
import { ATTENDANCE_MENU, MEMBERS_MENU, SETTINGS_MENU } from "@/shared/navigation/nav-config";
import { SecondaryNav } from "@/shared/navigation/secondary-nav";
import { PageHeader } from "@/shared/layout/page-header";

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("SecondaryNav", () => {
  it("renders destinations as links with exactly one current entry, and quick actions in a menu", () => {
    pathname = "/members";
    render(<SecondaryNav menu={MEMBERS_MENU} basePath="/members" audience={audienceOf("owner")} />);
    const nav = screen.getByRole("navigation", { name: "Members menu" });
    const links = within(nav).getAllByRole("link");
    expect(links.length).toBe(5);
    expect(links.filter((link) => link.hasAttribute("aria-current"))).toHaveLength(1);
    expect(within(nav).getByRole("link", { name: "Directory" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("list", { name: "Members" })).toBeInTheDocument();

    const button = screen.getByRole("button", { name: "Actions: Members" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    stubMenuLayout();
    fireEvent.keyDown(button, { key: "ArrowDown" });
    const actions = within(screen.getByRole("menu", { name: "Actions: Members" }));
    expect(actions.getByRole("menuitem", { name: "Import CSV" })).toHaveAttribute("href", "/members/import");
    // These are buttons of their own: beside the menu, and in the header.
    for (const name of ["Enroll and pay", "New enquiry"]) {
      expect(actions.queryByRole("menuitem", { name })).not.toBeInTheDocument();
    }
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    vi.unstubAllGlobals();
    expect(within(nav).queryByRole("link", { name: "Enroll and pay" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Enroll and pay" })).toHaveAttribute("href", "/members/new");
    // Pay now is in the payment step, not on the bar.
    expect(screen.queryByRole("link", { name: "Pay now" })).not.toBeInTheDocument();
  });

  it("follows the tab the page is on", () => {
    pathname = "/members";
    render(<SecondaryNav menu={MEMBERS_MENU} basePath="/members" audience={audienceOf("owner")} tab="issues" />);
    expect(screen.getByRole("link", { name: "Issues" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Directory" })).not.toHaveAttribute("aria-current");
  });

  it("shows a filter only for a screen that filters its own content, and keeps every entry", () => {
    pathname = "/settings/branch";
    const onQueryChange = vi.fn();
    render(
      <SecondaryNav
        menu={SETTINGS_MENU}
        basePath="/settings"
        audience={audienceOf("owner")}
        filterLabel="Filter settings"
        onQueryChange={onQueryChange}
      />,
    );
    fireEvent.change(screen.getByLabelText("Filter settings"), { target: { value: "zone" } });
    expect(onQueryChange).toHaveBeenCalledWith("zone");
    const nav = screen.getByRole("navigation", { name: "Settings menu" });
    expect(within(nav).getByRole("link", { name: "Branch & policies" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: /^Actions/ })).not.toBeInTheDocument();
  });

  it("uses in-page anchors on Attendance and tracks the hash", () => {
    pathname = "/attendance";
    render(<SecondaryNav menu={ATTENDANCE_MENU} basePath="/attendance" audience={audienceOf("owner")} />);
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

describe("SecondaryNav in the demo", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_FORGE_MODE", "demo"));
  afterEach(() => vi.unstubAllEnvs());

  it("leaves out the button the header already has", () => {
    pathname = "/members";
    render(<SecondaryNav menu={MEMBERS_MENU} basePath="/members" audience={audienceOf("owner")} />);
    expect(screen.queryByRole("link", { name: "Enroll and pay" })).not.toBeInTheDocument();
  });

  it("starts Attendance at the first section the viewer can see", () => {
    pathname = "/attendance";
    render(<SecondaryNav menu={ATTENDANCE_MENU} basePath="/attendance" audience={audienceOf("owner")} />);
    expect(screen.queryByRole("link", { name: "Occupancy" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check-in" })).toHaveAttribute("aria-current", "location");
  });
});

describe("PageHeader Back", () => {
  it("is one link named after where it goes", () => {
    render(<PageHeader title="Invoice" backHref="/billing" />);
    const back = screen.getByRole("link", { name: "Back to Payments & invoices" });
    expect(back).toHaveAttribute("href", "/billing");
    expect(back).toHaveTextContent("Back to Payments & invoices");
    // It is the only link: the page's own name is the title, not repeated in a trail.
    expect(within(screen.getByRole("navigation", { name: "Breadcrumb" })).getAllByRole("link")).toEqual([back]);
    expect(screen.getAllByText("Invoice")).toEqual([screen.getByRole("heading", { level: 1, name: "Invoice" })]);
  });

  it("goes to the nearest page above that has an address", () => {
    render(
      <PageHeader
        title="Account history"
        breadcrumbs={[
          { label: "Members", href: "/members" },
          { label: "Asha Rao", href: "/members/view?id=m1" },
          { label: "Records" },
          { label: "Account history" },
        ]}
      />,
    );
    expect(screen.getByRole("link", { name: "Back to Asha Rao" })).toHaveAttribute("href", "/members/view?id=m1");
    expect(screen.queryByRole("link", { name: /Members/ })).not.toBeInTheDocument();
  });

  it("runs a custom handler as a button", () => {
    const onBack = vi.fn();
    render(<PageHeader title="Step" backHref="/members" onBack={onBack} />);
    fireEvent.click(screen.getByRole("button", { name: "Back to Members" }));
    expect(onBack).toHaveBeenCalledOnce();
  });
});
