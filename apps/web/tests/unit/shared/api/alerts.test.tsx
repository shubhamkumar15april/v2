// @vitest-environment jsdom
import React from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { alertLines, demoOwnerAlerts, type OwnerAlerts } from "@/shared/api/alerts";
import { DEFAULT_ALERT_PREFERENCES, normalizePreferences } from "@/shared/customization/preferences";
import { DemoStoreProvider, useDemoStore } from "@/demo/demo-store";

const money = (minor: number, currency: string) => `${currency} ${minor / 100}`;

const sample: OwnerAlerts = {
  gymDay: "2026-12-22",
  currency: "INR",
  expiringPlans: { count: 2, windowDays: 14, items: [] },
  overdueDues: { count: 1, outstandingMinor: 150000, items: [] },
  inactiveMembers: { count: 6, expired: 3, frozen: 1, noPlan: 2 },
  failedPayments: { count: 0, days: 7, items: [] },
  backgroundJobs: {
    count: 0,
    items: [{ job: "membership_lifecycle", state: "ok", lastSucceededAt: "2026-12-22T00:05:00Z", lastError: null }],
  },
  approvals: { count: 0, items: [] },
  cashShortages: { count: 0, days: 7, items: [] },
  accountSecurity: { count: 0, days: 2, items: [] },
};

describe("owner alerts", () => {
  it("lists only enabled kinds that have something to show, linking each to its screen", () => {
    const lines = alertLines(sample, DEFAULT_ALERT_PREFERENCES, money);
    expect(lines.map((l) => l.kind)).toEqual(["planExpiries", "dues", "inactiveMembers"]);
    expect(lines[0]).toMatchObject({ title: "2 plans expiring", href: "/renewals", tone: "warning" });
    expect(lines[1]).toMatchObject({ title: "1 overdue invoice", detail: "INR 1500 outstanding", href: "/billing" });
    expect(lines[2]).toMatchObject({
      detail: "3 expired · 1 frozen · 2 no plan",
      href: "/members?status=not_active",
    });

    const off = alertLines(sample, { ...DEFAULT_ALERT_PREFERENCES, dues: false, planExpiries: false }, money);
    expect(off.map((l) => l.kind)).toEqual(["inactiveMembers"]);
  });

  it("puts a daily job that stopped or fails first, whatever the switches say", () => {
    const allOff = { planExpiries: false, dues: false, inactiveMembers: false, failedPayments: false };
    const lines = alertLines(
      {
        ...sample,
        backgroundJobs: {
          count: 2,
          items: [
            { job: "ledger_reconciliation", state: "late", lastSucceededAt: null, lastError: null },
            {
              job: "membership_lifecycle",
              state: "failing",
              lastSucceededAt: "2026-12-20T06:00:00Z",
              lastError: "23514 mem_1",
            },
          ],
        },
      },
      allOff,
      money,
    );
    expect(lines.map((l) => [l.title, l.tone])).toEqual([
      ["Daily ledger check has stopped", "danger"],
      ["Daily membership update is failing", "danger"],
    ]);
    expect(lines[0]!.detail).toContain("never");
    expect(lines[1]!.detail).toContain("20 Dec 2026");
    // The code and record id are for whoever runs Forge, not for the bell.
    expect(JSON.stringify(lines)).not.toContain("mem_1");
  });

  it("keeps every alert on by default and accepts only boolean overrides from saved preferences", () => {
    expect(Object.values(DEFAULT_ALERT_PREFERENCES).every(Boolean)).toBe(true);
    const prefs = normalizePreferences({ alerts: { dues: false, failedPayments: "no", unknown: true } });
    expect(prefs.alerts).toEqual({ ...DEFAULT_ALERT_PREFERENCES, dues: false });
  });
});

describe("demo owner alerts and member messages", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;
  const wrapper = ({ children }: { children: React.ReactNode }) => <DemoStoreProvider>{children}</DemoStoreProvider>;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    window.sessionStorage.clear();
  });

  afterEach(() => {
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("counts members without an active plan the same way the Members status filter does", () => {
    const { result } = renderHook(() => useDemoStore(), { wrapper });
    const alerts = demoOwnerAlerts(result.current.state, result.current);
    const statuses = result.current.state.members
      .filter((m) => m.status !== "anonymized")
      .map((m) => result.current.getDerivedMemberStatus(m.id));
    expect(alerts.inactiveMembers.expired).toBe(statuses.filter((s) => s === "expired").length);
    expect(alerts.inactiveMembers.frozen).toBe(statuses.filter((s) => s === "frozen").length);
    expect(alerts.inactiveMembers.noPlan).toBe(statuses.filter((s) => s === "none").length);
    expect(alerts.failedPayments.count).toBe(0);
  });

  it("queues a message only with consent, records opt-outs as skipped, and deduplicates by key", async () => {
    const { result } = renderHook(() => useDemoStore(), { wrapper });
    await act(async () => {
      await Promise.resolve();
    });
    const input = {
      memberId: "m_08",
      channel: "sms" as const,
      templateKey: "membership_activated",
      idempotencyKey: "membership-activated:ms_x:sms",
      payload: {},
    };

    let first: ReturnType<typeof result.current.queueReminder> | undefined;
    act(() => {
      first = result.current.queueReminder(input);
    });
    expect(first?.data).toMatchObject({ deduplicated: false, status: "skipped_opt_out", optedIn: false });

    let second: ReturnType<typeof result.current.queueReminder> | undefined;
    act(() => {
      result.current.setMessagingConsent("m_08", {
        smsOptIn: true,
        whatsappOptIn: false,
        emailOptIn: false,
        source: "enrollment_desk",
      });
      second = result.current.queueReminder({ ...input, idempotencyKey: "membership-activated:ms_y:sms" });
    });
    expect(second?.data).toMatchObject({ deduplicated: false, status: "queued", optedIn: true });

    let again: ReturnType<typeof result.current.queueReminder> | undefined;
    act(() => {
      again = result.current.queueReminder(input);
    });
    expect(again?.data).toEqual({ deduplicated: true });
    expect(result.current.state.reminders).toHaveLength(2);
    expect(result.current.state.messagingConsents?.[0]?.updatedSource).toBe("enrollment_desk");
  });

  it("says when something waits for this person, cash was missing, or an account or a safety rule changed", () => {
    const discount = {
      id: "ap_1",
      kind: "discount" as const,
      amountMinor: 50_000,
      currency: "INR",
      createdAt: "2026-12-29T08:00:00Z",
      requestedByName: "Pooja",
    };
    const shortage = { id: "csh_1", closedAt: "2026-12-28T16:00:00Z", shortMinor: 20_000, closedByName: null };
    const event = { id: "aud_1", occurredAt: "2026-12-29T08:00:00Z", personName: "Asha", ipAddress: null };
    const shown = (action: string, role: string | null) =>
      alertLines(
        {
          ...sample,
          approvals: { count: 1, items: [discount] },
          cashShortages: { count: 2, days: 7, items: [shortage] },
          accountSecurity: { count: 1, days: 2, items: [{ ...event, action, role }] },
        },
        DEFAULT_ALERT_PREFERENCES,
        money,
      ).filter((line) => ["approvals", "cashShortages", "accountSecurity"].includes(line.kind));
    expect(shown("auth.sign_in_failed", null)).toMatchObject([
      {
        title: "1 request to approve",
        detail: `A discount of ${money(50_000, "INR")}, asked for by Pooja`,
        href: "/approvals",
      },
      { title: "Cash was missing 2 times", href: "/counter", tone: "danger" },
      { title: "An account was locked", tone: "danger" },
    ]);
    expect(shown("role.assigned", "owner")[2]).toMatchObject({ detail: "Asha became an Owner", tone: "warning" });
    expect(shown("organization.rule_changed", null)[2]).toMatchObject({
      title: "A safety rule was changed",
      tone: "warning",
    });
  });
});
