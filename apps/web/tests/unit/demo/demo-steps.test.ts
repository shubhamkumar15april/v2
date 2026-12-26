// The demo store's pure steps follow the server's rules (demo-desk.ts, demo-counter.ts).
import { describe, expect, it } from "vitest";
import { closeDesk, openDesk, paySale, readCounter, sell, setPrice } from "@/demo/demo-counter";
import { callOffFreeze, markAttendance, setMemberStatus, updateMember, type DemoStep } from "@/demo/demo-desk";
import { createInitialDemoState } from "@/demo/demo-fixtures";
import type { DemoState } from "@/demo/types";

const seed = createInitialDemoState();
function ok<T>(step: DemoStep<T>) {
  if (!step.ok) throw new Error(step.error);
  return step;
}
const refusal = (step: DemoStep<unknown>) => (step.ok ? null : step.error);

describe("attendance", () => {
  const booking = seed.bookings.find((b) => b.status === "booked")!;
  const at = (offsetMs: number): DemoState => ({
    ...seed,
    classes: seed.classes.map((c) => ({ ...c, startsAt: new Date(Date.now() + offsetMs).toISOString() })),
  });
  const mark = (state: DemoState) =>
    markAttendance(state, booking.classId, [{ bookingId: booking.id, status: "attended" }]);

  it("is marked once the class has started", () => {
    expect(refusal(mark(at(60_000)))).toBe("Attendance can be marked once the class has started.");
    const { state } = ok(mark(at(-60_000)));
    expect(state.bookings.find((b) => b.id === booking.id)?.status).toBe("attended");
  });
});

describe("members", () => {
  it("cannot be marked as left while a plan runs, and can afterwards", () => {
    const running = seed.memberships.find((m) => m.status === "active" && m.endDate >= seed.todayGymDay)!;
    expect(refusal(setMemberStatus(seed, running.memberId, "inactive"))).toBe(
      "Cancel the member's membership before marking them inactive.",
    );
    const cancelled = {
      ...seed,
      memberships: seed.memberships.map((m) =>
        m.memberId === running.memberId ? { ...m, status: "cancelled" as const } : m,
      ),
    };
    const { state } = ok(setMemberStatus(cancelled, running.memberId, "inactive"));
    expect(state.members.find((m) => m.id === running.memberId)?.status).toBe("inactive");
  });

  it("keep a mobile number and email, and no two share a number", () => {
    const [first, second] = seed.members.filter((m) => m.phone);
    const values = { firstName: "Asha", lastName: "Rao", phone: first!.phone, email: "asha@example.com", notes: null };
    expect(refusal(updateMember(seed, first!.id, { ...values, email: null }))).toBe("Email is required.");
    expect(refusal(updateMember(seed, first!.id, { ...values, phone: null }))).toBe("Mobile number is required.");
    expect(refusal(updateMember(seed, second!.id, values))).toBe("Another member already uses this phone number.");
    expect(ok(updateMember(seed, first!.id, values)).state.members.find((m) => m.id === first!.id)?.firstName).toBe(
      "Asha",
    );
  });

  it("can call off a planned freeze without the end date moving", () => {
    const membership = seed.memberships.find((m) => m.status === "active")!;
    const freeze = { ...seed.freezes[0]!, id: "fz_plan", membershipId: membership.id, status: "scheduled" as const };
    const { state } = ok(callOffFreeze({ ...seed, freezes: [freeze, ...seed.freezes] }, membership.id));
    expect(state.freezes[0]?.status).toBe("cancelled");
    expect(state.memberships).toEqual(seed.memberships);
    expect(refusal(callOffFreeze(state, membership.id))).toBe("No active freeze found for this membership.");
  });
});

describe("counter", () => {
  const member = seed.members[0]!.id;

  it("sells from stock at the counter price and pays that invoice", () => {
    const sold = ok(sell(seed, member, [{ itemId: "item_demo_1", quantity: 2 }]));
    expect(sold.data).toMatchObject({ totalMinor: 24_000, status: "open" });
    expect(readCounter(sold.state).items[0]?.onHand).toBe(38);
    const input = { amountMinor: 24_000, method: "cash", externalReference: null };
    const { state } = ok(paySale(sold.state, sold.data.id, input));
    expect(state.invoices.find((i) => i.id === sold.data.id)?.status).toBe("paid");
    expect(state.allocations.at(-1)).toMatchObject({ invoiceId: sold.data.id, amountMinor: 24_000 });
  });

  it("refuses more than is in stock and anything without a price", () => {
    expect(refusal(sell(seed, member, [{ itemId: "item_demo_3", quantity: 5 }]))).toBe(
      "Only 4 pcs of Gym towel in stock.",
    );
    const straps = [{ itemId: "item_demo_4", quantity: 1 }];
    expect(refusal(sell(seed, member, straps))).toBe("Choose products that are for sale.");
    expect(ok(sell(ok(setPrice(seed, "item_demo_4", 30_000)).state, member, straps)).data.totalMinor).toBe(30_000);
  });

  it("expects the float plus cash taken, and a note when the count is off", () => {
    const opened = ok(openDesk(seed, 100_000)).state;
    expect(refusal(openDesk(opened, 0))).toBe("The cash desk is already open.");
    const sold = ok(sell(opened, member, [{ itemId: "item_demo_2", quantity: 1 }]));
    const input = { amountMinor: 35_000, method: "cash", externalReference: null };
    const { state } = ok(paySale(sold.state, sold.data.id, input));
    expect(readCounter(state).current?.expectedMinor).toBe(135_000);
    expect(refusal(closeDesk(state, 130_000, null))).toBe("Add a note explaining the difference.");
    expect(ok(closeDesk(state, 130_000, "Short change")).data).toBe(-5_000);
  });
});
