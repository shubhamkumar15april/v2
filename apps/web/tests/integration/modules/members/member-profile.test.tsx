// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/members/view",
  useSearchParams: () => new URLSearchParams(),
}));

import { SessionProvider } from "@/shared/auth/session-context";
import { DemoStoreProvider, useDemoStore } from "@/demo/demo-store";
import { DemoMemberDetailView } from "@/modules/members/screens/member-detail/demo-view";
import { QuickViewActions } from "@/modules/members/screens/members/shared";

async function renderDemo(node: React.ReactNode) {
  const view = render(
    <SessionProvider>
      <DemoStoreProvider>{node}</DemoStoreProvider>
    </SessionProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

/** Switches the demo role, as the role switcher in the demo banner does. */
function SwitchRole({ role }: { role: "owner" | "manager" | "reception" }) {
  const { setActiveRole } = useDemoStore();
  return (
    <button type="button" onClick={() => setActiveRole(role)}>
      act as {role}
    </button>
  );
}

const editMode = () => fireEvent.click(screen.getByRole("switch", { name: "Edit mode" }));

describe("member profile (demo mode)", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    window.sessionStorage.clear();
    // The sample records move to today; on this day they are as written.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-30T06:00:00Z") });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("opens with the plan, days left, dues, last visit and trainer at a glance", async () => {
    await renderDemo(<DemoMemberDetailView id="m_01" />);
    const glance = within(screen.getByLabelText("Member at a glance"));
    // ms_01 runs to 31 Jul 2027; the demo branch day is 30 Nov 2026.
    expect(glance.getByText("243 days left")).toBeTruthy();
    expect(glance.getByText("Annual Foundational · ends 31 Jul 2027")).toBeTruthy();
    expect(glance.getAllByText("Aarav Menon").length).toBeGreaterThan(0);
    expect(glance.getByText("30 Nov 2026")).toBeTruthy();
  });

  // Owner decision (2026-12-24): only Owners and Managers cancel a membership. Both backends enforce it too.
  it("offers Cancel membership to Owners and Managers only", async () => {
    await renderDemo(
      <>
        <SwitchRole role="owner" />
        <SwitchRole role="manager" />
        <SwitchRole role="reception" />
        <DemoMemberDetailView id="m_01" />
      </>,
    );
    const cancel = () => screen.queryByText("Cancel membership", { selector: "button" });
    expect(cancel()).toBeNull();
    editMode();
    expect(cancel()).toBeTruthy();
    fireEvent.click(screen.getByText("act as reception"));
    expect(cancel()).toBeNull();
    fireEvent.click(screen.getByText("act as manager"));
    expect(cancel()).toBeTruthy();
  });

  it("requires a reason before cancelling, and records it", async () => {
    function Events() {
      const { state } = useDemoStore();
      const details = state.membershipEvents.filter((e) => e.membershipId === "ms_01").map((e) => e.detail);
      return <output data-testid="events">{details.join(" | ")}</output>;
    }
    await renderDemo(
      <>
        <Events />
        <DemoMemberDetailView id="m_01" />
      </>,
    );
    editMode();
    fireEvent.click(screen.getByText("Cancel membership", { selector: "button" }));
    const dialog = within(screen.getByRole("dialog"));
    const confirm = dialog.getByRole("button", { name: "Cancel membership" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    const reason = dialog.getByLabelText(/Reason for cancelling/);
    fireEvent.change(reason, { target: { value: "   " } });
    expect(confirm.disabled).toBe(true);

    fireEvent.change(reason, { target: { value: "  Moving cities " } });
    expect(confirm.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(confirm);
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Membership cancelled (no automatic refund).")).toBeTruthy();
    expect(screen.getByTestId("events").textContent).toContain(
      "Membership cancelled (no automatic refund). Reason: Moving cities",
    );
  });

  it("keeps Cancel as a quiet action behind a confirmation, and freezes from the branch's today", async () => {
    await renderDemo(<DemoMemberDetailView id="m_01" />);
    editMode();
    const cancel = screen.getByText("Cancel membership", { selector: "button" });
    expect(cancel.className).not.toContain("danger-solid");
    fireEvent.click(cancel);
    const dialog = screen.getByText(/No automatic refund is issued/).closest("[role=dialog]") as HTMLElement;
    expect(dialog).toBeTruthy();
    fireEvent.keyDown(dialog, { key: "Escape" });

    fireEvent.click(screen.getByText("Freeze", { selector: "button" }));
    expect((screen.getByLabelText("Start date") as HTMLInputElement).value).toBe("2026-11-30");
    expect((screen.getByLabelText("Planned resume date") as HTMLInputElement).value).toBe("2026-12-07");
  });

  it("collects dues with the shared payment form and links to the real invoice afterwards", async () => {
    await renderDemo(<DemoMemberDetailView id="m_04" />);
    const glance = within(screen.getByLabelText("Member at a glance"));
    expect(glance.getByText("₹2,800.00")).toBeTruthy();

    fireEvent.click(screen.getByText("Collect payment").closest("button") as HTMLButtonElement);
    expect((screen.getByLabelText(/^Amount/) as HTMLInputElement).value).toBe("2800");
    fireEvent.click(screen.getByRole("radio", { name: /^Paid another way/ }));
    fireEvent.change(screen.getByLabelText("How was it paid?"), { target: { value: "upi_manual" } });
    fireEvent.click(screen.getByText("Record UPI payment", { selector: "button" }));
    await act(async () => {
      await Promise.resolve();
    });

    const done = screen.getByText(/Payment of ₹2,800.00 recorded \(UPI\)/);
    expect(done).toBeTruthy();
    const invoiceLink = screen.getByText(/View invoice & receipt/).closest("a") as HTMLAnchorElement;
    expect(invoiceLink.getAttribute("href")).toBe("/billing/invoices/view?id=inv_04");
    expect(screen.getByText("View payment").closest("a")?.getAttribute("href")).toMatch(
      /^\/billing\/payments\/view\?id=pay_/,
    );
    expect(screen.queryByText(/RCPT-/)).toBeNull();
    expect(glance.getByText("Nothing due")).toBeTruthy();
  });

  it("rejects an amount the ledger cannot store exactly, inside the form", async () => {
    await renderDemo(<DemoMemberDetailView id="m_04" />);
    fireEvent.click(screen.getByText("Collect payment").closest("button") as HTMLButtonElement);
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: "19.999" } });
    fireEvent.click(screen.getByRole("radio", { name: /^Paid another way/ }));
    fireEvent.change(screen.getByLabelText("How was it paid?"), { target: { value: "upi_manual" } });
    fireEvent.click(screen.getByText("Record UPI payment", { selector: "button" }));
    expect(screen.getByText("Enter a positive payment amount.").getAttribute("role")).toBe("alert");
  });
});

describe("Quick view actions", () => {
  afterEach(() => cleanup());

  const labels = () => screen.getAllByRole("link").map((link) => link.textContent);

  it("offers Collect payment only for dues, Enroll only with no plan, and Renew for an expired plan", () => {
    render(<QuickViewActions memberId="m_04" accessStatus="scheduled" outstandingMinor={280000} canCollect />);
    expect(labels()).toEqual(["Collect payment", "Open full profile"]);
    expect(screen.getByRole("link", { name: "Collect payment" }).getAttribute("href")).toBe(
      "/enroll/payment?memberId=m_04",
    );
    cleanup();

    render(<QuickViewActions memberId="m_09" accessStatus="none" outstandingMinor={0} canCollect />);
    expect(labels()).toEqual(["Enroll", "Open full profile"]);
    cleanup();

    render(<QuickViewActions memberId="m_02" accessStatus="expired" outstandingMinor={0} canCollect />);
    expect(labels()).toEqual(["Renew", "Open full profile"]);
    cleanup();

    render(<QuickViewActions memberId="m_01" accessStatus="active" outstandingMinor={0} canCollect />);
    expect(labels()).toEqual(["Open full profile"]);
  });

  it("shows trainers only the profile link", () => {
    render(<QuickViewActions memberId="m_04" accessStatus="none" outstandingMinor={280000} canCollect={false} />);
    expect(labels()).toEqual(["Open full profile"]);
  });
});
