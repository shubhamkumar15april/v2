// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/settings/branch",
  useSearchParams: () => new URLSearchParams(),
}));

import { DemoStoreProvider } from "@/demo/demo-store";
import { UpiPaymentQr } from "@/modules/billing";
import { SettingsHub } from "@/modules/organization";
import { previewMemberImport } from "@/modules/imports/api/imports";
import { rolePermissions } from "../../../support/permissions";
import { stubMenuLayout } from "../../../support/menu-layout";
import { sessionAnswer } from "../../../support/session-start";
import { SessionProvider, useSession } from "@/shared/auth/session-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { BranchListError } from "@/shared/layout/branch-list-error";
import { WorkspaceMenu } from "@/shared/layout/shell/workspace-menu";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { ThemeProvider } from "@/shared/theme/theme-context";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Phase 1 of the branch design: branch details come from the session, and a failed read never looks like "not set".
/** A rule above this page's range and one it does not know: saving something else must keep both. */
const policiesJson = JSON.stringify({ maxFreezeDays: 200, graceDays: 0, setElsewhere: true });

describe("branch details in server mode", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;
  let role: string;
  let branchesFail: boolean;
  let requests: { method: string; path: string; body: Record<string, unknown> | null }[];
  const branch = {
    id: "br_1",
    name: "Dubai Marina",
    timeZone: "Asia/Dubai",
    currency: "INR",
    defaultCountryCode: "+971",
    financialYearStartMonth: 1,
    isDefault: true,
    isCurrent: true,
    address: "12 Marina Walk",
    upiVpa: "gym@okaxis",
    upiPayeeName: null,
    version: 3,
  };

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    window.sessionStorage.clear();
    window.localStorage.clear();
    window.matchMedia ??= vi
      .fn()
      .mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    role = "owner";
    branchesFail = false;
    requests = [];
    stubMenuLayout();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
        const path = url.pathname.replace("/api/v1", "") + url.search;
        const body = typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : null;
        requests.push({ method: init?.method ?? "GET", path, body });
        const start = sessionAnswer(
          path,
          () => ({
            initialized: true,
            authenticated: true,
            user: { id: "usr_1", displayName: "Owner", role, permissions: rolePermissions(role) },
            branchId: "br_1",
            branchName: branch.name,
            branchCurrency: "AED",
            branchTimeZone: "Asia/Dubai",
            branchClosed: false,
            csrfToken: "csrf",
            expiresAt: null,
            mustChangePassword: false,
            mfa: null,
          }),
          branchesFail ? {} : { branches: { currentBranchId: "br_1", items: [branch] } },
        );
        if (start) return json(start);
        if (path.startsWith("/branches")) {
          if (branchesFail) return json({ status: 500, title: "Error", detail: "No" }, 500);
          const counts = path.includes("counts=true") ? { activeMembers: 42, staffCount: 5 } : {};
          return json({ currentBranchId: "br_1", items: [{ ...branch, ...counts }] });
        }
        if (path === "/settings") return json({ branch, policiesJson, preferencesJson: "{}", integrations: [] });
        return json({ items: [] });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  function SignedIn({ children }: { children: React.ReactNode }) {
    return useSession().authenticated ? <>{children}</> : null;
  }
  const show = (ui: React.ReactNode) =>
    render(
      <ThemeProvider>
        <SessionProvider>
          <DemoStoreProvider>
            <CustomizationProvider>
              <SignedIn>{ui}</SignedIn>
            </CustomizationProvider>
          </DemoStoreProvider>
        </SessionProvider>
      </ThemeProvider>,
    );
  const branchMenu = (
    <WorkspaceMenu
      onOpenChange={() => {}}
      workspaceName="Gym"
      activeMembersCount={null}
      online
      branchSubmitting={false}
      setBranchSubmitting={() => {}}
    />
  );
  const sent = (method: string, path: string) => requests.filter((r) => r.method === method && r.path === path);

  it("knows the branch's name, currency and zone from the session when the branch list fails", async () => {
    branchesFail = true;
    function Probe() {
      const p = useBranchProfile();
      return <p>{[p.name, p.currency, p.timeZone, p.details].join(" | ")}</p>;
    }
    show(<Probe />);
    expect(await screen.findByText("Dubai Marina | AED | Asia/Dubai | error")).toBeTruthy();
  });

  it("says the UPI ID could not be loaded, never that it is not set up, and tries again", async () => {
    branchesFail = true;
    show(<UpiPaymentQr amountMinor={50000} currency="INR" />);
    expect(await screen.findByText("The branch's UPI ID could not be loaded.")).toBeTruthy();
    expect(screen.queryByText("UPI QR not set up")).toBeNull();
    branchesFail = false;
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(await screen.findByRole("img", { name: /gym@okaxis/ })).toBeTruthy();
  });

  it("says so when the branch list could not be loaded", async () => {
    branchesFail = true;
    show(<BranchListError />);
    expect((await screen.findByRole("alert")).textContent).toContain("Your branches could not be loaded.");
  });

  it("reads member and staff counts only once the branch menu is open", async () => {
    show(branchMenu);
    const button = await screen.findByRole("button", { name: /Gym/ });
    // The branch list itself comes with the app start.
    expect(sent("GET", "/branches")).toHaveLength(0);
    expect(sent("GET", "/branches?counts=true")).toHaveLength(0);
    fireEvent.keyDown(button, { key: "Enter" });
    expect(await screen.findByText("42 active · 5 staff · INR")).toBeTruthy();
    expect(sent("GET", "/branches?counts=true")).toHaveLength(1);
  });

  it("shows trainers the branch without counts, and does not ask for them", async () => {
    role = "trainer";
    show(branchMenu);
    fireEvent.keyDown(await screen.findByRole("button", { name: /Gym/ }), { key: "Enter" });
    expect(await screen.findByText("INR")).toBeTruthy();
    expect(sent("GET", "/branches?counts=true")).toHaveLength(0);
  });

  it("asks for the password only when the UPI ID or payee name changes, and sends it with the save", async () => {
    show(<SettingsHub initialSection="branch" />);
    const vpa = (await screen.findByLabelText("UPI ID (VPA)")) as HTMLInputElement;
    await waitFor(() => expect(vpa.value).toBe("gym@okaxis"));
    expect(screen.queryByLabelText("Your current password")).toBeNull();
    expect(vpa).toBeDisabled();
    fireEvent.click(screen.getByRole("switch", { name: "Edit mode" }));
    expect(vpa).toBeEnabled();

    fireEvent.change(vpa, { target: { value: "new@okaxis" } });
    const saveButton = screen.getByRole("button", { name: /Save branch settings/ });
    fireEvent.click(saveButton);
    expect(await screen.findByText("Enter your current password to change the UPI ID or payee name.")).toBeTruthy();
    expect(sent("PATCH", "/settings")).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Your current password"), { target: { value: "correct horse" } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(sent("PATCH", "/settings")).toHaveLength(1));
    expect(sent("PATCH", "/settings")[0]?.body).toMatchObject({
      upiVpa: "new@okaxis",
      currentPassword: "correct horse",
    });
  });

  it("reads the branch form only where it is shown", async () => {
    show(<SettingsHub initialSection="appearance" />);
    expect(await screen.findByLabelText("Sidebar brand tagline")).toBeTruthy();
    expect(sent("GET", "/settings")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Filter settings"), { target: { value: "grace" } });
    expect(await screen.findByLabelText("Grace days after a membership ends")).toHaveProperty("value", "0");
    expect(sent("GET", "/settings")).toHaveLength(1);
  });

  it("sends only the rules that were changed, with the rest of the stored rules as they were", async () => {
    show(<SettingsHub initialSection="branch" />);
    const grace = await screen.findByLabelText("Grace days after a membership ends");
    fireEvent.click(screen.getByRole("switch", { name: "Edit mode" }));
    fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "Asia/Kolkata" } });
    expect(screen.getByText(/Each new day will start at midnight in this zone/)).toBeTruthy();
    const saveButton = () => screen.getByRole("button", { name: /Save branch settings/ });
    fireEvent.click(saveButton());
    await waitFor(() => expect(sent("PATCH", "/settings")).toHaveLength(1));
    expect(sent("PATCH", "/settings")[0]?.body).toMatchObject({ timeZone: "Asia/Kolkata", policiesJson: null });

    await screen.findByText("Branch settings saved.");
    fireEvent.click(screen.getByRole("switch", { name: "Edit mode" }));
    fireEvent.change(grace, { target: { value: "5" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(sent("PATCH", "/settings")).toHaveLength(2));
    const body = sent("PATCH", "/settings")[1]?.body as { policiesJson: string };
    expect(JSON.parse(body.policiesJson)).toEqual({ maxFreezeDays: 200, graceDays: 5, setElsewhere: true });
  });

  it("asks before it resets the look and layout, and says when it is done", async () => {
    show(<SettingsHub initialSection={undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "Reset look and layout" }));
    expect(screen.queryByText("Your look and layout are back to the defaults.")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Reset to defaults" }));
    expect(await screen.findByText("Your look and layout are back to the defaults.")).toBeTruthy();
  });

  it("names the branch on the CSV preview, which does not go through apiFetch", async () => {
    await previewMemberImport("name\nAda", { csrfToken: "csrf", branchId: "br_1" });
    const [, init] = vi.mocked(globalThis.fetch).mock.calls.at(-1) ?? [];
    expect(new Headers(init?.headers).get("X-Forge-Branch")).toBe("br_1");
  });
});
