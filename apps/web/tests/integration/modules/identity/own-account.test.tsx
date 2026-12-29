// @vitest-environment jsdom
// My account, an invitation link, and signing in or choosing a password with a code sent by email.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiFetchOptions } from "@/shared/auth/session-context";

const { session, answers } = vi.hoisted(() => ({
  session: {
    user: null as { id: string; role: string; displayName: string } | null,
    loading: false,
    authenticated: false,
    mustChangePassword: false,
    branches: [],
    branchTimeZone: "Asia/Kolkata",
    mfa: null as null | { mfaEnabled: boolean; verifiedAt: string | null; remainingRecoveryCodes: number },
    apiFetch: vi.fn(),
    refreshSession: vi.fn(async () => {}),
    setCsrfToken: vi.fn(),
    logout: vi.fn(async () => {}),
  },
  answers: {} as Record<string, unknown>,
}));

vi.mock("@/shared/config/mode", async (original) => ({ ...(await original<object>()), isDemoMode: () => false }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/my-account",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: () => session,
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { InvitationScreen, LoginScreen, MyAccountScreen } from "@/modules/identity";

/** As the app does it: the store is always there, and stays unused outside the demo. */
const open = (screenToOpen: React.ReactElement) => render(<DemoStoreProvider>{screenToOpen}</DemoStoreProvider>);

const device = (id: string, current: boolean) => ({
  id,
  current,
  createdAt: "2026-12-01T05:00:00.000Z",
  lastSeenAt: "2026-12-02T05:00:00.000Z",
  clientSummary: current ? "Chrome on Windows" : "Safari on iPhone",
});
const account = (more: object = {}) => ({
  displayName: "Pooja Hegde",
  email: "pooja@example.com",
  version: 2,
  lastLoginAt: null,
  emailVerifiedAt: null,
  emailCodes: true,
  mfa: null,
  twoStepRequired: false,
  activity: [],
  roles: [{ role: "reception", roleName: "Receptionist", branchName: "Main" }],
  sessions: [device("se_1", true), device("se_2", false)],
  ...more,
});
const writes = () =>
  session.apiFetch.mock.calls.filter(([, options]) => (options as ApiFetchOptions | undefined)?.method);
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  for (const key of Object.keys(answers)) delete answers[key];
  Object.assign(session, {
    user: null,
    authenticated: false,
    mustChangePassword: false,
    mfa: null,
  });
  session.setCsrfToken.mockReset();
  session.logout.mockReset().mockResolvedValue(undefined);
  session.apiFetch.mockReset();
  session.apiFetch.mockImplementation(async (path: string) => ({ data: answers[path] ?? {} }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

describe("My account", () => {
  beforeEach(() => {
    Object.assign(session, {
      user: { id: "us_1", role: "reception", displayName: "Pooja Hegde" },
      authenticated: true,
    });
    answers["/api/v1/me/account"] = account();
  });

  it("shows the roles and devices, and signs out one device or all of them", async () => {
    open(<MyAccountScreen />);
    expect(await screen.findByText("Receptionist")).toBeInTheDocument();
    press("Sign out Safari on iPhone");
    await waitFor(() => expect(writes()).toEqual([["/api/v1/me/sessions/se_2/revoke", { method: "POST" }]]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign out of this device" })).toBeEnabled());
    press("Sign out everywhere");
    expect(session.logout).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      [...dialog.querySelectorAll("button")].find((button) => button.textContent === "Sign out everywhere")!,
    );
    await waitFor(() => expect(session.logout).toHaveBeenCalledWith({ everywhere: true }));
  });

  it("verifies the email address with a code", async () => {
    open(<MyAccountScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Send me a code" }));
    fireEvent.change(await screen.findByLabelText("Code from the email"), { target: { value: "123456" } });
    press("Confirm email");
    await waitFor(() =>
      expect(writes().map(([path, options]) => [path, (options as ApiFetchOptions).body])).toEqual([
        ["/api/v1/me/email-verification", undefined],
        ["/api/v1/me/email-verification/confirm", { code: "123456" }],
      ]),
    );
  });

  it("says so when the server cannot send a code", async () => {
    answers["/api/v1/me/account"] = account({ emailCodes: false });
    open(<MyAccountScreen />);
    expect(await screen.findByText(/has not set up email yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send me a code" })).toBeNull();
  });

  it("turns on two-step sign-in with a QR code or a key, and shows the recovery codes once", async () => {
    session.user!.role = "manager";
    answers["/api/v1/auth/mfa/setup"] = {
      secretBase32: "JBSWY3DPEHPK3PXP",
      otpauthUri: "otpauth://totp/Forge:pooja%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Forge&digits=6&period=30",
    };
    answers["/api/v1/auth/mfa/verify"] = {
      enabled: true,
      recoveryCodes: ["AAAAA-BBBBB-CCCCC-DDDDD"],
      csrfToken: "next",
      expiresAt: "2026-12-29T05:00:00.000Z",
    };
    open(<MyAccountScreen />);
    fireEvent.change(document.getElementById("mfa-setup-password")!, { target: { value: "my password" } });
    press("Set up two-step sign-in");
    expect(await screen.findByRole("img", { name: "QR code for your authenticator app" })).toBeInTheDocument();
    expect(screen.getByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
    type(/6-digit code from the app/, "123456");
    press("Turn on");
    expect(await screen.findByText("AAAAA-BBBBB-CCCCC-DDDDD")).toBeInTheDocument();
    expect(session.setCsrfToken).toHaveBeenCalledWith("next");
    expect(screen.queryByText("JBSWY3DPEHPK3PXP")).toBeNull();
    press("I have saved them");
    expect(screen.queryByText("AAAAA-BBBBB-CCCCC-DDDDD")).toBeNull();
    expect(writes().map(([path, options]) => [path, (options as ApiFetchOptions).body])).toEqual([
      ["/api/v1/auth/mfa/setup", { currentPassword: "my password" }],
      ["/api/v1/auth/mfa/verify", { code: "123456" }],
    ]);
  });

  it("renews the recovery codes and turns two-step sign-in off, each with the password and a code", async () => {
    session.user!.role = "manager";
    session.mfa = { mfaEnabled: true, verifiedAt: null, remainingRecoveryCodes: 2 };
    answers["/api/v1/auth/mfa/recovery-codes"] = { recoveryCodes: ["EEEEE-FFFFF-11111-22222"] };
    answers["/api/v1/auth/mfa/disable"] = { enabled: false, csrfToken: "off", expiresAt: "2026-12-29T05:00:00.000Z" };
    const confirm = async (button: string, code: string) => {
      const dialog = await screen.findByRole("dialog");
      type("Your current password", "my password");
      type("Authenticator or recovery code (if MFA is on)", code);
      fireEvent.click([...dialog.querySelectorAll("button")].find((found) => found.textContent === button)!);
    };
    open(<MyAccountScreen />);
    press("Get new recovery codes");
    await confirm("Get new codes", "123456");
    expect(await screen.findByText("EEEEE-FFFFF-11111-22222")).toBeInTheDocument();
    press("I have saved them");
    press("Turn off");
    await confirm("Turn off", "EEEEE-FFFFF-11111-22222");
    await waitFor(() => expect(session.setCsrfToken).toHaveBeenCalledWith("off"));
    expect(writes().map(([path, options]) => [path, (options as ApiFetchOptions).body])).toEqual([
      ["/api/v1/auth/mfa/recovery-codes", { currentPassword: "my password", totpCode: "123456" }],
      ["/api/v1/auth/mfa/disable", { currentPassword: "my password", recoveryCode: "EEEEE-FFFFF-11111-22222" }],
    ]);
  });

  it("does not offer to turn off two-step sign-in that the organization requires", async () => {
    session.user!.role = "manager";
    session.mfa = { mfaEnabled: true, verifiedAt: null, remainingRecoveryCodes: 2 };
    answers["/api/v1/me/account"] = account({ twoStepRequired: true });
    open(<MyAccountScreen />);
    expect(await screen.findByText(/Your organization requires it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn off" })).not.toBeInTheDocument();
  });

  it("asks for nothing but the new password while a temporary one is in use", () => {
    session.mustChangePassword = true;
    open(<MyAccountScreen />);
    expect(screen.getByText("Temporary password change required")).toBeInTheDocument();
    expect(session.apiFetch).not.toHaveBeenCalled();
  });
});

describe("An invitation link", () => {
  const invitation = {
    organizationName: "Iron Gym",
    branchName: "Main",
    role: "reception",
    roleName: "Receptionist",
    email: "nisha@example.com",
    displayName: "Nisha",
    expiresAt: "2026-12-09T05:00:00.000Z",
    hasAccount: false,
    emailCodes: true,
  };

  it("creates the account with a code from the email, and sends the person to sign in", async () => {
    window.location.hash = "#secret-token";
    answers["/api/v1/auth/invitations/lookup"] = invitation;
    open(<InvitationScreen />);
    expect(await screen.findByText("Join Iron Gym")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Choose a password/), "not before the address is checked").toBeNull();
    press("Send me a code");
    await screen.findByLabelText("Code from the email");
    type("Code from the email", "123456");
    expect(writes().at(-1)).toEqual([
      "/api/v1/auth/invitations/lookup",
      { method: "POST", body: { token: "secret-token", sendCode: true } },
    ]);
    type(/Choose a password/, "a long password");
    press("Accept the invitation");
    expect(await screen.findByRole("link", { name: "Go to sign in" })).toHaveAttribute("href", "/login");
    expect(writes().at(-1)).toEqual([
      "/api/v1/auth/invitations/accept",
      {
        method: "POST",
        body: { token: "secret-token", password: "a long password", displayName: "Nisha", code: "123456" },
      },
    ]);
  });

  it("says why somebody new cannot join while email codes are not set up", async () => {
    window.location.hash = "#secret-token";
    answers["/api/v1/auth/invitations/lookup"] = { ...invitation, emailCodes: false };
    open(<InvitationScreen />);
    expect(await screen.findByRole("alert")).toHaveTextContent("email codes are not set up");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks an existing account for its own password, and refuses half a link", async () => {
    window.location.hash = "#secret-token";
    answers["/api/v1/auth/invitations/lookup"] = { ...invitation, hasAccount: true };
    const { unmount } = open(<InvitationScreen />);
    expect(await screen.findByLabelText("Your password")).toBeInTheDocument();
    expect(screen.queryByLabelText("Your name")).toBeNull();
    unmount();
    window.location.hash = "";
    open(<InvitationScreen />);
    expect(screen.getByRole("alert")).toHaveTextContent("This link is not complete");
  });
});

describe("Signing in with an email code", () => {
  const server = (emailCodes: boolean) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ initialized: true, authenticated: false, emailCodes }))),
    );

  it("is not offered while the server cannot send codes", async () => {
    server(false);
    open(<LoginScreen />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    press(/Forgot password/);
    expect(screen.getByText(/Contact your gym Owner or Manager/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in with an email code" })).toBeNull();
  });

  it("still asks for the authenticator code when it is on", async () => {
    server(true);
    answers["/api/v1/auth/otp/verify"] = { mfaRequired: true, mfaChallengeToken: "challenge", user: null };
    open(<LoginScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with an email code" }));
    type("Email", "pooja@example.com");
    press("Send me a code");
    expect(await screen.findByText(/If this address can use a code/)).toBeInTheDocument();
    type("Code from the email", "123456");
    press("Sign in");
    expect(await screen.findByText("Two-factor verification")).toBeInTheDocument();
  });

  it("chooses a new password and goes back to signing in", async () => {
    server(true);
    open(<LoginScreen />);
    await screen.findByRole("button", { name: "Sign in with an email code" });
    press("Forgot password?");
    type("Email", "pooja@example.com");
    press("Send me a code");
    fireEvent.change(await screen.findByLabelText("Code from the email"), { target: { value: "123456" } });
    type(/New password/, "a long password");
    press("Save the new password");
    expect(await screen.findByText(/Your password was changed/)).toBeInTheDocument();
    expect(writes().map(([path]) => path)).toEqual(["/api/v1/auth/recovery", "/api/v1/auth/recovery/confirm"]);
  });
});
