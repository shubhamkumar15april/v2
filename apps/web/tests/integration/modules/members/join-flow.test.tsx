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

import { CustomizationProvider } from "@/shared/customization/preferences";
import { ThemeProvider } from "@/shared/theme/theme-context";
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
import EnrollPayScreen from "@/modules/members/screens/join/enroll-pay-flow";
import InactiveMembersScreen from "@/modules/members/screens/inactive-members-screen";
import { DemoMembersContent } from "@/modules/members/screens/members/demo-view";

/** Renders one step on its URL, as a fresh page load: the demo store hydrates from sessionStorage first. */
/** Which buttons the step's bar shows, in order. */
function barButtons(): string[] {
  const bar = screen.getByRole("button", { name: "Cancel" }).parentElement!.parentElement!;
  return within(bar)
    .getAllByRole("button")
    .map((b) => b.textContent ?? "");
}

/** The two walks render five screens each; under a parallel run they can take longer than Vitest's 5 s default. */
const WALK_TIMEOUT_MS = 20_000;

window.matchMedia = vi
  .fn()
  .mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });

async function renderStep(node: React.ReactNode, url: string) {
  searchParams = new URLSearchParams(url.split("?")[1] ?? "");
  cleanup();
  const view = render(
    <SessionProvider>
      <DemoStoreProvider>
        <ThemeProvider>
          <CustomizationProvider>{node}</CustomizationProvider>
        </ThemeProvider>
      </DemoStoreProvider>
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

/** The Member step starts with a search; this opens the form for someone who is not there yet. */
const addNewMember = () => fireEvent.click(screen.getByRole("button", { name: "Add new member" }));

describe("Enroll and pay (member → plan → payment → done)", () => {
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

  it("sends the old /enroll addresses to Enroll and pay, keeping the member and lead", async () => {
    await renderStep(<MemberEnrollScreen />, "/enroll?memberId=m_08");
    expect(pushMock).toHaveBeenCalledWith("/members/new?memberId=m_08");
    await renderStep(<JoinPlanScreen />, "/enroll/plan?memberId=m_08&leadId=lead_9&membershipId=ms_1");
    expect(lastPush()).toBe("/members/new?memberId=m_08&leadId=lead_9");
  });

  it(
    "enrolls a new member: details, plan, part payment, save, then the invoice and message",
    async () => {
      await renderStep(<EnrollPayScreen />, "/members/new");
      const stepper = screen.getByRole("navigation", { name: "Enroll and pay steps" });
      expect(
        within(stepper)
          .getAllByRole("listitem")
          .map((li) => li.textContent?.replace(/\d/g, "").trim()),
      ).toEqual(["Member", "Plan", "Payment", "Invoice & done"]);

      // Step 1: who. The search comes first, with nothing to save or continue with.
      expect(barButtons()).toEqual(["Cancel"]);
      addNewMember();
      expect(barButtons()).toEqual(["Cancel", "Save member only", "Continue to Plan"]);
      fillDetails();
      const membersBefore = demoMemberCount();
      fireEvent.click(screen.getByRole("button", { name: "Continue to Plan" }));

      // Step 2: the plan, with the charges beside it.
      expect(barButtons()).toEqual(["Back", "Cancel", "Save, pay later", "Continue to Payment"]);
      expect(screen.getByLabelText(/^Start date/)).toHaveValue();
      expect(within(screen.getByRole("region", { name: "Summary" })).getByText("Asha Verma")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Continue to Payment" }));

      // Step 3: payment. A part payment must be below the total, and the button says what it takes.
      expect(barButtons()).toEqual(["Back", "Cancel", expect.stringMatching(/^Pay now /)]);
      fireEvent.click(screen.getByRole("radio", { name: /^Paid another way/ }));
      fireEvent.click(screen.getByRole("button", { name: /^Save and collect/ }));
      expect(screen.getByRole("alert")).toHaveTextContent("Choose how it was paid.");
      fireEvent.change(screen.getByLabelText("How was it paid?"), { target: { value: "cash" } });
      expect(barButtons()).toEqual(["Back", "Cancel", expect.stringMatching(/^Save and collect /)]);
      fireEvent.click(screen.getByRole("radio", { name: /Part payment/ }));
      fireEvent.change(screen.getByLabelText(/^Amount now/), { target: { value: "999999" } });
      fireEvent.click(screen.getByRole("button", { name: /^Save and collect/ }));
      expect(screen.getByRole("alert")).toHaveTextContent("A partial payment is less than the invoice total.");
      fireEvent.change(screen.getByLabelText(/^Amount now/), { target: { value: "100" } });
      expect(screen.getByText("Paying now").nextElementSibling).toHaveTextContent("100");
      expect(demoMemberCount()).toBe(membersBefore);
      fireEvent.click(screen.getByRole("button", { name: /^Save and collect .*100/ }));

      // Step 4: done, with the record and the next actions.
      expect(await screen.findByText("Member enrolled")).toBeInTheDocument();
      expect(demoMemberCount()).toBe(membersBefore + 1);
      expect(screen.getByRole("link", { name: "Open member profile" }).getAttribute("href")).toMatch(
        /^\/members\/view\?id=/,
      );
      // The receipt is the invoice page itself, not a second layout.
      expect(screen.getByRole("link", { name: "Invoice and receipt" }).getAttribute("href")).toMatch(
        /^\/billing\/invoices\/view\?id=/,
      );
      const messageUrl = screen.getByRole("link", { name: "Send welcome message" }).getAttribute("href")!;
      expect(messageUrl).toMatch(/^\/enroll\/notify\?.*invoiceId=/);
      // After saving there is nothing to go back to or cancel.
      expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();

      // The invoice step shows the partial payment; the message page queues the welcome message.
      await renderStep(<JoinInvoiceScreen />, messageUrl.replace("/enroll/notify", "/enroll/invoice"));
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
      expect(screen.getByRole("link", { name: "Enroll another" })).toHaveAttribute("href", "/members/new");
    },
    WALK_TIMEOUT_MS,
  );

  it(
    "takes the payment online: saves, shows the QR code, and finishes when it is paid or taken another way",
    async () => {
      const toPayment = async () => {
        await renderStep(<EnrollPayScreen />, "/members/new");
        addNewMember();
        fillDetails();
        fireEvent.click(screen.getByRole("button", { name: "Continue to Plan" }));
        fireEvent.click(screen.getByRole("button", { name: "Continue to Payment" }));
        fireEvent.click(screen.getByRole("button", { name: /^Pay now / }));
      };
      await toPayment();
      // Saved, and waiting for the member's phone.
      expect(await screen.findByRole("img", { name: /QR code to pay/ })).toBeInTheDocument();
      expect(screen.getByText("Asha Verma is enrolled.")).toBeInTheDocument();
      expect(screen.queryByText("Member enrolled")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /Simulate the payment/ }));
      expect(await screen.findByText("Member enrolled")).toBeInTheDocument();
      expect(screen.getByText("Still due").nextElementSibling).toHaveTextContent("0.00");
      expect(screen.getByRole("link", { name: "Invoice and receipt" }).getAttribute("href")).toMatch(
        /^\/billing\/invoices\/view\?id=/,
      );
      cleanup();

      // The member pays cash after all: the same invoice, no second enrollment.
      window.sessionStorage.clear();
      await toPayment();
      const members = demoMemberCount();
      fireEvent.click(await screen.findByRole("button", { name: "Take it another way" }));
      fireEvent.change(screen.getByLabelText("How was it paid?"), { target: { value: "cash" } });
      fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
      expect(await screen.findByText("Member enrolled")).toBeInTheDocument();
      expect(screen.getByText("Still due").nextElementSibling).toHaveTextContent("0.00");
      expect(demoMemberCount()).toBe(members);
    },
    WALK_TIMEOUT_MS,
  );

  it("saves a new member without a plan straight from the first step, and offers to enroll them later", async () => {
    await renderStep(<EnrollPayScreen />, "/members/new");
    addNewMember();
    const membersBefore = demoMemberCount();
    // The required fields are checked first.
    fireEvent.click(screen.getByRole("button", { name: "Save member only" }));
    expect(screen.queryByText("Member saved")).not.toBeInTheDocument();
    fillDetails();
    fireEvent.click(screen.getByRole("button", { name: "Save member only" }));
    expect(await screen.findByText("Member saved")).toBeInTheDocument();
    expect(demoMemberCount()).toBe(membersBefore + 1);
    expect(screen.getByRole("link", { name: "Enroll in a plan" }).getAttribute("href")).toMatch(
      /^\/members\/new\?memberId=/,
    );
  });

  it(
    "starts at Plan for a member opened from their profile, and saves with the payment left for later",
    async () => {
      await renderStep(<EnrollPayScreen />, "/members/new?memberId=m_08&leadId=lead_9");
      expect(screen.getByRole("heading", { name: "Enroll and pay" })).toBeInTheDocument();
      const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
      expect(within(crumbs).getByRole("link", { name: /^Back to Enquiry: / })).toHaveAttribute(
        "href",
        "/leads/view?id=lead_9",
      );
      expect(screen.getByRole("button", { name: "Continue to Payment" })).toBeInTheDocument();
      // Back shows who was chosen, so the wrong person can be changed.
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(screen.getByRole("button", { name: "Choose someone else" })).toBeInTheDocument();
      expect(barButtons()).toEqual(["Cancel", "Continue to Plan"]);
      fireEvent.click(screen.getByRole("button", { name: "Continue to Plan" }));

      // Leaving the whole fee due is confirmed first.
      fireEvent.click(screen.getByRole("button", { name: "Save, pay later" }));
      const dialog = screen.getByRole("dialog", { name: "Save without taking payment?" });
      expect(dialog).toHaveTextContent(/stays due/);
      fireEvent.click(within(dialog).getByRole("button", { name: "Save, pay later" }));
      expect(await screen.findByText("Member enrolled")).toBeInTheDocument();
      expect(screen.getByText("Paid now").nextElementSibling).toHaveTextContent(/0/);
    },
    WALK_TIMEOUT_MS,
  );

  it("asks for a person before moving on, and clears the message on the next change", async () => {
    await renderStep(<EnrollPayScreen />, "/members/new");
    fireEvent.submit(screen.getByRole("button", { name: "Cancel" }).closest("form")!);
    expect(screen.getByRole("alert")).toHaveTextContent("Search for the person, or add a new member.");
    // The next change clears the message, so it never sits beside an answer that fixes it.
    addNewMember();
    expect(screen.queryByRole("alert")).toBeNull();
    fillDetails();
    fireEvent.change(screen.getByLabelText(/^First name/), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save member only" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^First name/), { target: { value: "Asha" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens the enquiry page for the old add-a-lead link", async () => {
    await renderStep(<EnrollPayScreen />, "/members/new?kind=lead");
    expect(lastPush()).toBe("/leads/new");
  });

  it("keeps the details when going back, and asks before Cancel discards unsaved work", async () => {
    await renderStep(<EnrollPayScreen />, "/members/new");
    addNewMember();
    fillDetails();
    fireEvent.click(screen.getByRole("button", { name: "Continue to Plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText(/^First name/)).toHaveValue("Asha");
    expect(screen.getByLabelText(/^Mobile number/)).toHaveValue("+919000000777");

    fireEvent.click(screen.getByRole("button", { name: "Continue to Plan" }));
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

  it("lists expired members with Renew, members without a plan with Re-enroll, and who stopped visiting", async () => {
    await renderStep(<DemoMembersContent />, "/members?status=expired");
    const renew = screen.getAllByRole("link", { name: "Renew" });
    expect(renew.length).toBeGreaterThan(0);
    expect(renew[0]!.getAttribute("href")).toMatch(/^\/members\/view\?id=.+#renew$/);

    cleanup();
    await renderStep(<DemoMembersContent />, "/members?status=none");
    expect(screen.queryByRole("link", { name: "Renew" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Re-enroll" })[0]!.getAttribute("href")).toMatch(
      /^\/members\/new\?memberId=/,
    );

    cleanup();
    await renderStep(<DemoMembersContent />, "/members?status=not_visiting");
    expect(screen.getByRole("region", { name: "Members not visiting" })).toBeInTheDocument();
    expect(screen.getByLabelText("No check-in for")).toHaveValue("30");
  });

  it("sends the old address to the directory's status filter, keeping the group", async () => {
    await renderStep(<InactiveMembersScreen />, "/members/inactive?tab=none");
    expect(lastPush()).toBe("/members?status=none");
  });
});
