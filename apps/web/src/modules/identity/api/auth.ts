// Identity API: first-run setup, sign-in (with the MFA challenge step), password change and TOTP enrolment.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type LoginResult = Schemas["LoginResultDto"];
export type IssuedSession = Schemas["IssuedSessionDto"];
export type MfaStatus = Schemas["MfaStatusDto"];
export type MfaSetup = Schemas["MfaSetupDto"];
export type MfaEnabled = Schemas["MfaEnabledDto"];
export type SetupInput = Schemas["SetupRequest"];

/**
 * Whether the server has been set up. Called before sign-in, so it uses plain fetch (no session, no CSRF token);
 * rejects when the server does not answer with 2xx.
 */
export async function getSetupStatus(): Promise<Schemas["SetupStatusDto"]> {
  const response = await fetch("/api/v1/setup/status", { credentials: "include", cache: "no-store" });
  if (!response.ok) throw new Error("Status check failed");
  return (await response.json()) as Schemas["SetupStatusDto"];
}

export async function completeSetup(apiFetch: ApiFetch, input: SetupInput): Promise<void> {
  await apiFetch("/api/v1/setup", { method: "POST", body: input });
}

export async function login(apiFetch: ApiFetch, email: string, password: string): Promise<LoginResult> {
  const { data } = await apiFetch<LoginResult>("/api/v1/auth/login", { method: "POST", body: { email, password } });
  return data;
}

/** Second sign-in step: a TOTP code, or a one-time recovery code. */
export async function answerMfaChallenge(
  apiFetch: ApiFetch,
  input: Schemas["MfaChallengeRequest"],
): Promise<IssuedSession> {
  const { data } = await apiFetch<IssuedSession>("/api/v1/auth/mfa/challenge", { method: "POST", body: input });
  return data;
}

/** Changes the password; this session stays signed in and every other session ends. */
export async function changePassword(
  apiFetch: ApiFetch,
  currentPassword: string,
  newPassword: string,
): Promise<Schemas["PasswordChangedDto"]> {
  const { data } = await apiFetch<Schemas["PasswordChangedDto"]>("/api/v1/auth/change-password", {
    method: "POST",
    body: { currentPassword, newPassword },
  });
  return data;
}

export async function getMfaStatus(apiFetch: ApiFetch): Promise<MfaStatus> {
  const { data } = await apiFetch<MfaStatus>("/api/v1/auth/mfa/status");
  return data;
}

export async function startMfaSetup(apiFetch: ApiFetch): Promise<MfaSetup> {
  const { data } = await apiFetch<MfaSetup>("/api/v1/auth/mfa/setup", { method: "POST", body: {} });
  return data;
}

export async function verifyMfa(apiFetch: ApiFetch, code: string): Promise<MfaEnabled> {
  const { data } = await apiFetch<MfaEnabled>("/api/v1/auth/mfa/verify", { method: "POST", body: { code } });
  return data;
}
