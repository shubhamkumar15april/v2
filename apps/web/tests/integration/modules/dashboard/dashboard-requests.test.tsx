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
};

const START = "/api/v1/session?include=branches,preferences,overview,alerts";
const HOME_START = `${START},insights,renewals,classes,audit`;
const HOME = "/api/v1/overview?include=insights,renewals,classes,audit";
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
        user: { id: "usr_1", displayName: "Asha", role, permissions: ["overview"] },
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
    case HOME:
      return {
        ...overview,
        included: {
          insights: null,
          renewals: { items: [] },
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
