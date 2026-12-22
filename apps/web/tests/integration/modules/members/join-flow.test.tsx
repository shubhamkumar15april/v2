// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const pushMock = vi.fn();
let searchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: pushMock, back: vi.fn() }),
  usePathname: () => "/members/new",
  useSearchParams: () => searchParams,
}));

import { SessionProvider } from "@/shared/auth/session-context";
import { DemoStoreProvider } from "@/demo/demo-store";
import {
  JoinDoneScreen,
  JoinInvoiceScreen,
  JoinNotifyScreen,
  JoinPlanScreen,
  activationMessageKey,
  activationMessageText,
  joinHref,
} from "@/modules/members";
import MemberEnrollScreen from "@/modules/members/screens/join/join-member-screen";
import AddMemberScreen from "@/modules/members/screens/join/add-member-flow";
import InactiveMembersScreen from "@/modules/members/screens/inactive-members-screen";

/** Renders one step on its URL, as a fresh page load: the demo store hydrates from sessionStorage first. */
/** The two walks render five screens each; under a parallel run they can take longer than Vitest's 5 s default. */
const WALK_TIMEOUT_MS = 20_000;

async function renderStep(node: React.ReactNode, url: string) {
  searchParams = new URLSearchParams(url.split("?")[1] ?? "");
  cleanup();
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

/** The URL the screen navigated to last. */
function lastPush(): string {
  const call = pushMock.mock.calls.at(-1);
  if (!call) throw new Error("The screen did not navigate.");
  return String(call[0]);
}

function fillDetails() {
  fireEvent.change(screen.getByLabelText(/^First name/), { target: { value: "Asha" } });
  fireEvent.change(screen.getByLabelText(/^Last name/), { target: { value: "Verma" } });
  fireEvent.change(screen.getByLabelText(/^Mobile number/), { target: { value: "+919000000777" } });
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "asha.verma@example.test" } });
}

/** Members in the demo store, read back from what it persisted. */
function demoMemberCount(): number {
  const raw = window.sessionStorage.getItem("forge.demo.state.v1");
  return raw ? (JSON.parse(raw) as { members: unknown[] }).members.length : -1;
}

describe("Add member (member details → membership → payment → review → complete)", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    window.sessionStorage.clear();
    pushMock.mockReset();
  });

  afterEach(() => {
    cleanup();
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("builds the follow-up page URLs with only the parameters that are set", () => {
    expect(joinHref("member", {})).toBe("/members/new");
    expect(joinHref("plan", { memberId: "m_1", leadId: "" })).toBe("/members/new?memberId=m_1");
    expect(joinHref("payment", { memberId: "m_1", membershipId: "ms_1", invoiceId: "inv_1" })).toBe(
      "/enroll/payment?memberId=m_1&membershipId=ms_1&invoiceId=inv_1",
    );
    expect(joinHref("account", { memberId: "m_1", message: "queued" })).toBe(
      "/enroll/done?memberId=m_1&message=queued",
    );
  });

  it("keys the activation message per membership and channel, and states the invoice status", () => {
    expect(activationMessageKey("ms_1", "sms")).toBe("membership-activated:ms_1:sms");
    const text = activationMessageText(
      {
        firstName: "Divya",
        planName: "Monthly",
        startDate: "2026-12-01",
        endDate: "2026-12-30",
        invoiceNumber: "INV-1",
        paymentLabel: "Partly paid",
      },
      (d) => d,
    );
    expect(text).toBe(
      "Welcome, Divya! Your Monthly plan is active from 2026-12-01 to 2026-12-30. Invoice INV-1 is partly paid.",
    );
  });

  it("sends the old /enroll addresses to Add member, keeping the member and lead", async () => {
    await renderStep(<MemberEnrollScreen />, "/enroll?memberId=m_08");
    expect(pushMock).toHaveBeenCalledWith("/members/new?memberId=m_08");
    await renderStep(<JoinPlanScreen />, "/enroll/plan?memberId=m_08&leadId=lead_9&membershipId=ms_1");
    expect(lastPush()).toBe("/members/new?memberId=m_08&leadId=lead_9");
  });

  it(
    "adds a new member in one flow: details, plan, partial payment, review, then the invoice and message",
    async () => {
      await renderStep(<AddMemberScreen />, "/members/new");
      const stepper = screen.getByRole("navigation", { name: "Add member steps" });
      expect(
        within(stepper)
          .getAllByRole("listitem")
          .map((li) => li.textContent?.replace(/\d/g, "").trim()),
      ).toEqual(["Member details", "Membership", "Payment", "Review", "Complete"]);

      // Step 1: details. Nothing is saved yet.
      fillDetails();
      const membersBefore = demoMemberCount();
      fireEvent.click(screen.getByRole("button", { name: "Next: Membership" }));

      // Step 2: membership. Enroll now is the default; the end date follows the plan.
      expect(screen.getByRole("radio", { name: /Enroll now/ })).toBeChecked();
      expect(screen.getByRole("radio", { name: /Save profile without enrollment/ })).not.toBeChecked();
      expect(screen.getByLabelText(/^Start date/)).toHaveValue();
      fireEvent.click(screen.getByRole("button", { name: "Next: Payment" }));

      // Step 3: payment. A partial amount must be below the total.
      fireEvent.click(screen.getByRole("radio", { name: /Record partial payment/ }));
      fireEvent.change(screen.getByLabelText(/^Amount received/), { target: { value: "999999" } });
      fireEvent.click(screen.getByRole("button", { name: "Next: Review" }));
      expect(screen.getByRole("alert")).toHaveTextContent("A partial payment is less than the invoice total.");
      fireEvent.change(screen.getByLabelText(/^Amount received/), { target: { value: "100" } });
      fireEvent.click(screen.getByRole("button", { name: "Next: Review" }));

      // Step 4: review summarizes member, plan, charges and the payment arrangement; still nothing saved.
      expect(screen.getByText("Asha Verma")).toBeInTheDocument();
      expect(screen.getByText("+919000000777")).toBeInTheDocument();
      expect(screen.getByText("Invoice total")).toBeInTheDocument();
      expect(screen.getByText("Partial payment.")).toBeInTheDocument();
      expect(demoMemberCount()).toBe(membersBefore);
      fireEvent.click(screen.getByRole("button", { name: "Create member & enroll" }));

      // Step 5: complete, with the record and the next actions.
      expect(await screen.findByText("Member enrolled")).toBeInTheDocument();
      expect(demoMemberCount()).toBe(membersBefore + 1);
      expect(screen.getByRole("link", { name: "Open member profile" }).getAttribute("href")).toMatch(
        /^\/members\/view\?id=/,
      );
      const invoiceUrl = screen.getByRole("link", { name: "Invoice and receipt" }).getAttribute("href")!;
      expect(invoiceUrl).toMatch(/^\/enroll\/invoice\?.*invoiceId=.*paymentId=/);
      expect(screen.getByRole("link", { name: "Send welcome message" }).getAttribute("href")).toMatch(
        /^\/enroll\/notify\?/,
      );
      // After saving there is nothing to go back to or cancel.
      expect(screen.queryByRole("button", { name: /^Back to/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();

      // The invoice page shows the partial payment; the message page queues the welcome message.
      await renderStep(<JoinInvoiceScreen />, invoiceUrl);
      expect(screen.getAllByText("Partly paid").length).toBeGreaterThan(0);
      expect(screen.queryByRole("navigation", { name: /steps/i })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Send welcome message" }));
      const notifyUrl = lastPush();
      await renderStep(<JoinNotifyScreen />, notifyUrl);
      expect(screen.getByText(/Your .* plan is active from/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Queue message" }));
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/queued/i));
      fireEvent.click(screen.getByRole("button", { name: "Account history" }));
      await renderStep(<JoinDoneScreen />, lastPush());
      expect(screen.getByText("Payments")).toBeInTheDocument();
      expect(screen.queryByText("No payments yet.")).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Add another member" })).toHaveAttribute("href", "/members/new");
    },
    WALK_TIMEOUT_MS,
  );

  it(
    "saves a profile without enrollment: payment is skipped and Complete offers to enroll later",
    async () => {
      await renderStep(<AddMemberScreen />, "/members/new");
      fillDetails();
      fireEvent.click(screen.getByRole("button", { name: "Next: Membership" }));
      fireEvent.click(screen.getByRole("radio", { name: /Save profile without enrollment/ }));
      fireEvent.click(screen.getByRole("button", { name: "Next: Review" }));
      expect(screen.getByText(/skipped/)).toBeInTheDocument();
      expect(screen.getByText("None: profile only, enroll later")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Back to Membership" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Create member" }));
      expect(await screen.findByText("Member created")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Enroll in a plan" }).getAttribute("href")).toMatch(
        /^\/members\/new\?memberId=/,
      );
    },
    WALK_TIMEOUT_MS,
  );

  it(
    "enrolls an existing member from Membership on, and lets the desk pay later",
    async () => {
      await renderStep(<AddMemberScreen />, "/members/new?memberId=m_08&leadId=lead_9");
      expect(screen.getByRole("heading", { name: "Enroll member" })).toBeInTheDocument();
      const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
      expect(within(crumbs).getByRole("link", { name: /^Lead: / })).toHaveAttribute("href", "/leads/view?id=lead_9");
      const steps = screen.getByRole("navigation", { name: "Add member steps" });
      expect(steps).toHaveTextContent(/Member: /);
      // The chosen member's step is done but locked: it is not offered as a way back.
      expect(within(steps).queryByRole("button")).not.toBeInTheDocument();
      // An existing member always enrolls, and there is no details step to go back to.
      expect(screen.queryByRole("radio", { name: /Save profile without enrollment/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Back to/ })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Next: Payment" }));
      fireEvent.click(screen.getByRole("radio", { name: /Pay later/ }));
      fireEvent.click(screen.getByRole("button", { name: "Next: Review" }));
      expect(screen.getByText("Pay later.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Confirm enrollment" }));
      expect(await screen.findByText("Member enrolled")).toBeInTheDocument();
      expect(screen.getByText("Paid now").nextElementSibling).toHaveTextContent(/0/);
    },
    WALK_TIMEOUT_MS,
  );

  it("keeps the details when going back, and asks before Cancel discards unsaved work", async () => {
    await renderStep(<AddMemberScreen />, "/members/new");
    fillDetails();
    fireEvent.click(screen.getByRole("button", { name: "Next: Membership" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to Member details" }));
    expect(screen.getByLabelText(/^First name/)).toHaveValue("Asha");
    expect(screen.getByLabelText(/^Mobile number/)).toHaveValue("+919000000777");

    fireEvent.click(screen.getByRole("button", { name: "Next: Membership" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Nothing has been saved yet.");
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(lastPush()).toBe("/members");
  });
});

describe("Inactive members", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("lists expired members with Renew and Re-enroll, and members without a plan with Re-enroll", async () => {
    await renderStep(<InactiveMembersScreen />, "/members/inactive");
    expect(screen.getByRole("tab", { name: /Expired/ })).toHaveAttribute("aria-selected", "true");
    const renew = screen.getAllByRole("link", { name: "Renew" });
    expect(renew.length).toBeGreaterThan(0);
    expect(renew[0]!.getAttribute("href")).toMatch(/^\/members\/view\?id=.+#renew$/);
    expect(screen.getAllByRole("link", { name: "Re-enroll" })[0]!.getAttribute("href")).toMatch(
      /^\/members\/new\?memberId=/,
    );

    await renderStep(<InactiveMembersScreen />, "/members/inactive?tab=none");
    expect(screen.getByRole("tab", { name: /No plan/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("link", { name: "Renew" })).not.toBeInTheDocument();
  });
});
