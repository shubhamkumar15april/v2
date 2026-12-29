// @vitest-environment jsdom
// Counts what the dashboard asks the server for when it opens, through the page tree of app/layout.tsx. The header and
// the page both show figures of the branch overview; the app start brings the header's.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

const { place } = vi.hoisted(() => ({ place: { pathname: "/overview" } }));
vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() };
  return {
    useRouter: () => router,
    usePathname: () => place.pathname,
    useSearchParams: () => new URLSearchParams(),
  };
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { OverviewScreen } from "@/modules/dashboard";
import { SessionProvider } from "@/shared/auth/session-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { AppShell } from "@/shared/layout/app-shell";
import { rolePermissions } from "../../../support/permissions";
import { ThemeProvider } from "@/shared/theme/theme-context";

const overview = {
  branchId: "br_1",
  branchName: "Main",
  gymDay: "2026-12-24",
  currency: "INR",
  checkInsToday: 4,
  distinctCheckInsToday: 4,
  activeMembers: 37,
  frozenMembers: 0,
  classesToday: 0,
  unassignedClassesTodayCount: 0,
  outstandingMinor: 0,
  openInvoicesCount: 0,
  renewalsDueCount: 0,
  plansCount: 2,
  overdueMaintenanceCount: 0,
  followUpsDueTodayCount: 0,
  totalBranches: 1,
  limitations: "",
};

const alerts = {
  gymDay: "2026-12-24",
  currency: "INR",
  expiringPlans: { count: 0, windowDays: 7, items: [] },
  overdueDues: { count: 0, outstandingMinor: 0, items: [] },
  inactiveMembers: { count: 0, expired: 0, frozen: 0, noPlan: 0 },
  failedPayments: { count: 0, days: 7, items: [] },
  approvals: { count: 0, items: [] },
  cashShortages: { count: 0, days: 7, items: [] },
  accountSecurity: { count: 0, days: 2, items: [] },
  backgroundJobs: { count: 0, items: [] },
};

const START = "/api/v1/session?include=branches,preferences,overview,alerts";
const HOME_START = `${START},insights,classes,audit`;
const HOME = "/api/v1/overview?include=insights,classes,audit";
const sentAs = (path: string) => path.replace("/api/v1", "");

function answer(path: string, role: string): unknown {
  switch (path) {
    case HOME_START: {
      const { included, ...session } = answer(START, role) as { included: object };
      const desk = (answer(HOME, role) as { included: object }).included;
      return { ...session, included: { ...included, ...desk } };
    }
    case START:
      return {
        ...(answer("/api/v1/session", role) as object),
        included: {
          branches: { currentBranchId: "br_1", items: [] },
          preferences: { preferencesJson: "{}", branchPreferencesJson: "{}", hasPersonalOverride: false },
          overview,
          alerts: role === "reception" ? null : alerts,
          unavailable: [],
        },
      };
    case "/api/v1/session":
      return {
        initialized: true,
        authenticated: true,
        user: { id: "usr_1", displayName: "Asha", role, permissions: rolePermissions(role) },
        branchId: "br_1",
        branchName: "Main",
        branchCurrency: "INR",
        branchTimeZone: "Asia/Kolkata",
        branchClosed: false,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        csrfToken: "token",
        mustChangePassword: false,
        mfa: null,
      };
    case "/api/v1/overview":
      return overview;
    case "/api/v1/alerts":
      return alerts;
    case HOME:
      return {
        ...overview,
        included: {
          insights: null,
          classes: { items: [] },
          audit: null,
          unavailable: [],
        },
      };
    default:
      return { items: [], total: 0, nextCursor: null };
  }
}

describe("requests the dashboard makes when it opens", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;
  let requests: string[];
  let view: ReturnType<typeof render>;

  const tree = (page: React.ReactNode) => (
    <ThemeProvider>
      <SessionProvider>
        <DemoStoreProvider>
          <CustomizationProvider>
            <AppShell>{page}</AppShell>
          </CustomizationProvider>
        </DemoStoreProvider>
      </SessionProvider>
    </ThemeProvider>
  );

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    window.matchMedia ??= vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  async function open(pathname: string, role: string, page: React.ReactNode) {
    place.pathname = pathname;
    window.history.replaceState(null, "", pathname);
    requests = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
      const path = url.pathname + url.search;
      requests.push(sentAs(path));
      await new Promise((resolve) => setTimeout(resolve, 5));
      return Response.json(answer(path, role));
    });
    view = render(tree(page));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
  }

  it.each(["owner", "manager", "reception"])("opens the gym desk with one request in all (%s)", async (role) => {
    await open("/overview", role, <OverviewScreen />);
    expect(requests).toEqual([sentAs(HOME_START)]);
    expect(screen.getAllByText("37").length).toBeGreaterThan(0);
  });

  /** Answers the app start part by part, as the server does; the test decides when the next line goes out. */
  async function openInParts(role: string) {
    const { included, ...session } = answer(HOME_START, role) as { included: Record<string, unknown> };
    const { unavailable, ...parts } = included;
    parts.insights = {
      currency: "INR",
      netCashCollectedMinor: 123_400,
      attendanceSeries: [{ day: "2026-12-24", count: 4 }],
    };
    let line!: (text: string) => void;
    let end!: (error?: Error) => void;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        line = (text) => controller.enqueue(new TextEncoder().encode(text));
        end = (error) => (error ? controller.error(error) : controller.close());
      },
    });
    place.pathname = "/overview";
    window.history.replaceState(null, "", "/overview");
    requests = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
      const path = url.pathname + url.search;
      requests.push(sentAs(path));
      if (path !== HOME_START) return Response.json(answer(path, role));
      return new Response(body, { headers: { "Content-Type": "application/json" } });
    });
    const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 60))));
    const send = async (...keys: string[]) => {
      line(keys.map((key) => `${JSON.stringify(key)}:${JSON.stringify(parts[key])},\n`).join(""));
      await settle();
    };
    render(tree(<OverviewScreen />));
    line(`${JSON.stringify(session).slice(0, -1)},"included":{\n`);
    await settle();
    return {
      send,
      async finish() {
        line(`"unavailable":${JSON.stringify(unavailable)}}}`);
        end();
        await settle();
      },
      async cutOff() {
        end(new TypeError("network error"));
        await settle();
      },
    };
  }

  it("shows each part of the gym desk when it arrives, and never none or zero before", async () => {
    const start = await openInParts("owner");
    await start.send("branches", "preferences", "overview");
    expect(screen.getAllByText("37").length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Loading")).toBeTruthy();
    expect(screen.queryByText(/^₹0(\.00)?$/, { selector: "a[href='/insights'] *" })).toBeNull();
    expect(screen.getByLabelText("Loading check-in trend")).toBeTruthy();
    expect(screen.getByLabelText("Loading attendance and classes")).toBeTruthy();
    expect(screen.getByLabelText("Loading recent activity")).toBeTruthy();
    expect(screen.queryByText("All caught up")).toBeNull();
    expect(screen.queryByText("No classes scheduled yet.", { exact: false })).toBeNull();
    expect(screen.queryByText("Branch setup checklist")).toBeNull();

    await start.send("alerts", "insights");
    expect(screen.getByText(/^₹1,234/)).toBeTruthy();
    expect(screen.getByLabelText("Daily check-ins chart")).toBeTruthy();
    await start.send("classes");
    expect(screen.getByText("No classes scheduled yet.", { exact: false })).toBeTruthy();
    expect(screen.getByText("All caught up")).toBeTruthy();
    expect(screen.getByLabelText("Loading recent activity")).toBeTruthy();
    await start.send("audit");
    await start.finish();
    expect(screen.queryByLabelText("Loading recent activity")).toBeNull();
    expect(requests).toEqual([sentAs(HOME_START)]);
  });

  it("asks by itself for what is missing when the app start breaks off", async () => {
    const start = await openInParts("owner");
    await start.send("branches", "preferences", "overview");
    await start.cutOff();
    expect(requests.slice(1).sort()).toEqual([sentAs("/api/v1/alerts"), sentAs(HOME)].sort());
    expect(screen.getAllByText("37").length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Loading recent activity")).toBeNull();
  });

  it("reads the gym desk with one request when coming from another page", async () => {
    await open("/members", "owner", <p>elsewhere</p>);
    expect(requests).toEqual([sentAs(START)]);
    place.pathname = "/overview";
    view.rerender(tree(<OverviewScreen />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(requests.slice(1)).toEqual([sentAs(HOME)]);
  });

  it("keeps the first answers, so coming straight back does not read again", async () => {
    await open("/overview", "reception", <OverviewScreen />);
    const before = requests.length;
    view.rerender(tree(<p>elsewhere</p>));
    view.rerender(tree(<OverviewScreen />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(requests.slice(before)).toEqual([]);
  });

  it("starts every other page, header included, with one request", async () => {
    await open("/members", "reception", <p>page</p>);
    expect(requests).toEqual([sentAs(START)]);
    expect(screen.getByText("page")).toBeTruthy();
  });
});
