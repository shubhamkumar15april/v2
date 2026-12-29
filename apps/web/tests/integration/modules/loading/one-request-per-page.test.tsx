// @vitest-environment jsdom
// A page opens with one request (docs/architecture/loading-strategy.md). The dashboard, billing and the counter may
// send more. Requests are counted at fetch(), below the read cache, as the server would see them.
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionAnswer } from "../../../support/session-start";

const { place } = vi.hoisted(() => ({ place: { search: "" } }));
vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() };
  return {
    useRouter: () => router,
    usePathname: () => "/",
    useSearchParams: () => new URLSearchParams(place.search),
  };
});

import { DemoStoreProvider } from "@/demo/demo-store";
import TrainerDetailScreen from "@/modules/catalog/screens/trainer-detail-screen";
import { ServerClassesView } from "@/modules/classes/screens/classes/server-view";
import EnrollPayScreen from "@/modules/members/screens/join/enroll-pay-flow";
import { ServerMembersContent } from "@/modules/members/screens/members/server-view";
import { ServerRenewalsView } from "@/modules/memberships/screens/renewals/server-view";
import AssetsScreen from "@/modules/operations/screens/assets-screen";
import { ServerAttendanceView } from "@/modules/operations/screens/attendance/server-view";
import DoorPunchesScreen from "@/modules/biometrics/screens/door-punches-screen";
import ShiftsScreen from "@/modules/operations/screens/shifts-screen";
import AssessmentsScreen from "@/modules/portal/screens/assessments-screen";
import WorkoutsScreen from "@/modules/portal/screens/workouts-screen";
import { SessionProvider, useSession } from "@/shared/auth/session-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { rolePermissions } from "../../../support/permissions";
import { ThemeProvider } from "@/shared/theme/theme-context";

vi.setConfig({ testTimeout: 20_000 });

const list = { items: [], nextCursor: null, total: 0 };
const connector = { connector: null, devices: [], bridge: null };
const trainer = {
  id: "trn_1",
  name: "Coach",
  specialty: "Strength",
  phone: null,
  email: null,
  status: "active",
  availability: [],
  version: 1,
};
const member = { id: "mb_1", memberCode: "M-1", displayName: "Asha Rao", firstName: "Asha", lastName: "Rao" };
const health = { items: [], consents: [], hasActiveConsent: false, disclaimer: "" };

/** Page, role, address, the one request, and what it answers. */
const pages: [string, () => React.ReactNode, string, string, string, object][] = [
  [
    "Members",
    () => <ServerMembersContent />,
    "owner",
    "",
    "/members?include=trainers,overview",
    { ...list, included: { trainers: list, overview: { openInvoicesCount: 0 }, unavailable: [] } },
  ],
  [
    "Enroll and pay",
    () => <EnrollPayScreen />,
    "reception",
    "",
    "/enroll/workspace",
    { plans: list, trainers: list, member: null, lead: null, unavailable: [] },
  ],
  [
    "Check-in",
    () => <ServerAttendanceView />,
    "owner",
    "",
    "/attendance?include=biometrics,members",
    { ...list, included: { biometrics: connector, members: list, unavailable: [] } },
  ],
  [
    "Door punches",
    () => <DoorPunchesScreen />,
    "owner",
    "",
    "/integrations/biometrics/punches?include=biometrics",
    { ...list, included: { biometrics: connector, unavailable: [] } },
  ],
  [
    "Classes",
    () => <ServerClassesView />,
    "owner",
    "",
    "/classes?include=trainers",
    { ...list, included: { trainers: list, unavailable: [] } },
  ],
  [
    "Renewals",
    () => <ServerRenewalsView />,
    "reception",
    "",
    "/renewals?include=inactive",
    { ...list, included: { inactive: list, unavailable: [] } },
  ],
  [
    "Equipment",
    () => <AssetsScreen />,
    "owner",
    "",
    "/maintenance?include=assets,staff",
    { ...list, included: { assets: list, staff: list, unavailable: [] } },
  ],
  [
    "Shifts",
    () => <ShiftsScreen />,
    "owner",
    "",
    "/shifts?include=staff",
    { ...list, included: { staff: list, unavailable: [] } },
  ],
  [
    "Trainer",
    () => <TrainerDetailScreen />,
    "owner",
    "id=trn_1",
    "/trainers/trn_1?include=members,classes",
    { ...trainer, included: { members: list, classes: list, unavailable: [] } },
  ],
  [
    "Workouts",
    () => <WorkoutsScreen />,
    "trainer",
    "",
    "/portal?include=workouts",
    { member: null, trainer: { assignedMembers: [member] }, included: { workouts: health, unavailable: [] } },
  ],
  [
    "Assessments",
    () => <AssessmentsScreen />,
    "trainer",
    "",
    "/portal?include=assessments",
    { member: null, trainer: { assignedMembers: [member] }, included: { assessments: health, unavailable: [] } },
  ],
];

function SignedIn({ children }: { children: React.ReactNode }) {
  return useSession().authenticated ? <>{children}</> : null;
}

describe("requests a page opens with", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    // Any address but the gym desk, whose parts would come with the app start.
    window.history.replaceState(null, "", "/members");
    window.matchMedia ??= vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia;
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it.each(pages)("%s", async (_name, screen, role, search, path, body) => {
    place.search = search;
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
      // The page's own search and page size are not this test's business; what the read includes is.
      const include = url.searchParams.get("include");
      const name = url.pathname.replace("/api/v1", "") + (include ? `?include=${include}` : "");
      requests.push(name);
      await new Promise((resolve) => setTimeout(resolve, 5));
      const session = () => ({
        initialized: true,
        authenticated: true,
        user: { id: "usr_1", displayName: "Asha", role, permissions: rolePermissions(role) },
        branchId: "br_1",
        branchName: "Main",
        branchCurrency: "INR",
        branchTimeZone: "Asia/Kolkata",
        branchClosed: false,
        expiresAt: null,
        csrfToken: "token",
        mustChangePassword: false,
        mfa: null,
      });
      const start = sessionAnswer(name, session, {
        branches: { currentBranchId: "br_1", items: [] },
        preferences: { preferencesJson: "{}", branchPreferencesJson: "{}", hasPersonalOverride: false },
      });
      if (start) return Response.json(start);
      if (name === path) return Response.json(body);
      return Response.json({ status: 404, title: "Not found", detail: name }, { status: 404 });
    });
    render(
      <ThemeProvider>
        <SessionProvider>
          <DemoStoreProvider>
            <CustomizationProvider>
              <SignedIn>{screen()}</SignedIn>
            </CustomizationProvider>
          </DemoStoreProvider>
        </SessionProvider>
      </ThemeProvider>,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    // Which server has videos is asked once per tab; only the exercise library sits on a page of its own.
    expect(requests.filter((name) => name !== "/media/videos")).toEqual([
      "/session?include=branches,preferences,overview,alerts",
      path,
    ]);
  });
});
