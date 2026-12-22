// @vitest-environment jsdom
import React from "react";
import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DemoStoreProvider, useDemoStore } from "@/demo/demo-store";

function wrapper({ children }: { children: React.ReactNode }) {
  return <DemoStoreProvider>{children}</DemoStoreProvider>;
}

describe("M1 Demo Store Workflows", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
  });

  afterEach(() => {
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });
  it("seeds 12 members across all derived statuses", () => {
    const { result } = renderHook(() => useDemoStore(), { wrapper });
    expect(result.current.state.members.length).toBe(12);

    const statuses = new Set(result.current.state.members.map((m) => result.current.getDerivedMemberStatus(m.id)));
    expect(statuses).toContain("active");
    expect(statuses).toContain("frozen");
    expect(statuses).toContain("scheduled");
    expect(statuses).toContain("expired");
    expect(statuses).toContain("none");
  });

  it("enforces freeze duration cap and recalculates end_date on resume (AC-007/AC-008)", () => {
    const { result } = renderHook(() => useDemoStore(), { wrapper });

    // m_01 has Annual plan (maxFreezeDays = 30), ends 2027-07-31
    act(() => {
      const tooLong = result.current.freezeMembership({
        membershipId: "ms_01",
        startDate: "2026-11-30",
        plannedResumeDate: "2027-01-10",
        reason: "Long trip",
      });
      expect(tooLong.ok).toBe(false);
    });

    // Freeze ms_01 starting today (2026-11-30) -> remaining_days = (2027-07-31 - 2026-11-30) + 1 = 244
    act(() => {
      const okFreeze = result.current.freezeMembership({
        membershipId: "ms_01",
        startDate: "2026-11-30",
        plannedResumeDate: "2026-12-10",
        reason: "Travel",
      });
      expect(okFreeze.ok).toBe(true);
    });

    expect(result.current.getDerivedMemberStatus("m_01")).toBe("frozen");

    act(() => {
      const resumed = result.current.resumeMembership("ms_01");
      expect(resumed.ok).toBe(true);
    });

    const ms01 = result.current.state.memberships.find((m) => m.id === "ms_01");
    expect(ms01?.status).toBe("active");
    expect(ms01?.endDate).toBe("2027-07-31");
  });

  it("promotes first eligible waitlisted member and skips expired member on booking cancel (AC-112)", () => {
    const { result } = renderHook(() => useDemoStore(), { wrapper });

    // cls_02 has bkg_01 (booked m_01), bkg_02 (booked m_02), bkg_03 (waitlisted m_07 expired), bkg_04 (waitlisted m_12 active)
    act(() => {
      const res = result.current.cancelBooking("bkg_01");
      expect(res.ok).toBe(true);
    });

    const bkg03 = result.current.state.bookings.find((b) => b.id === "bkg_03");
    const bkg04 = result.current.state.bookings.find((b) => b.id === "bkg_04");
    expect(bkg03?.status).toBe("skipped");
    expect(bkg03?.skipReason).toBeTruthy();
    expect(bkg04?.status).toBe("booked");
  });

  it("enforces exact refund deallocation math (AC-136)", () => {
    const { result } = renderHook(() => useDemoStore(), { wrapper });

    // pay_09: amount 770000, allocated 720000 to inv_09, unallocated 50000
    act(() => {
      const bad = result.current.refundPayment({
        paymentId: "pay_09",
        amountMinor: 100000,
        reason: "Partial refund",
        deallocations: [{ invoiceId: "inv_09", amountMinor: 10000 }], // should be 50000
      });
      expect(bad.ok).toBe(false);
    });

    act(() => {
      const good = result.current.refundPayment({
        paymentId: "pay_09",
        amountMinor: 100000,
        reason: "Partial refund",
        deallocations: [{ invoiceId: "inv_09", amountMinor: 50000 }],
      });
      expect(good.ok).toBe(true);
    });

    expect(result.current.getInvoiceOutstandingMinor("inv_09")).toBe(50000);
    expect(result.current.getPaymentUnallocatedMinor("pay_09")).toBe(0);
  });

  it("supports Google Meet, Zoom, and Hybrid class delivery modes and validates URLs", () => {
    const { result } = renderHook(() => useDemoStore(), { wrapper });

    act(() => {
      const badZoom = result.current.createClass({
        name: "Bad Zoom Class",
        trainerId: null,
        startsAt: "2026-12-06T09:00:00Z",
        endsAt: "2026-12-06T10:00:00Z",
        capacity: 10,
        deliveryMode: "zoom",
        meetingUrl: "https://meet.google.com/abc-defg-hij",
      });
      expect(badZoom.ok).toBe(false);
    });

    let createdId = "";
    act(() => {
      const created = result.current.createClass({
        name: "Morning Google Meet Mobility",
        trainerId: "tr_02",
        startsAt: "2026-12-06T09:00:00Z",
        endsAt: "2026-12-06T10:00:00Z",
        capacity: 15,
        deliveryMode: "google_meet",
        meetingUrl: "https://meet.google.com/for-gekl-mno",
      });
      expect(created.ok).toBe(true);
      expect(created.data?.deliveryMode).toBe("google_meet");
      expect(created.data?.meetingUrl).toBe("https://meet.google.com/for-gekl-mno");
      createdId = created.data?.id ?? "";
    });

    act(() => {
      const updated = result.current.updateClassDelivery({
        classId: createdId,
        deliveryMode: "hybrid",
        meetingUrl: "https://zoom.us/j/98421039999",
        location: "Studio B",
      });
      expect(updated.ok).toBe(true);
      expect(updated.data?.deliveryMode).toBe("hybrid");
      expect(updated.data?.location).toBe("Studio B");
      expect(updated.data?.meetingUrl).toBe("https://zoom.us/j/98421039999");
    });
  });
});
