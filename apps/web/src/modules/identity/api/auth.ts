// Identity API: first-run setup, sign-in (with the MFA challenge step), password change and TOTP enrolment.
import type { components } from "@/generated/api-schema";
import { timeLimit } from "@/shared/api/client";
import type { ApiFetch } from "@/shared/auth/session-context";
import type { OwnerStepUpInput } from "@/shared/ui/owner-step-up-fields";

type Schemas = components["schemas"];
export type LoginResult = Schemas["LoginResultDto"];
export type IssuedSession = Schemas["IssuedSessionDto"];
export type MfaSetup = Schemas["MfaSetupDto"];
export type MfaEnabled = Schemas["MfaEnabledDto"];
export type SetupInput = Schemas["SetupRequest"];

/**
 * What the server offers before sign-in: whether it has been set up, and whether it can send codes by email. Uses plain
 * fetch (no session, no CSRF token); rejects when the server does not answer with 2xx.
 */
export async function getServerState(): Promise<{ initialized: boolean; emailCodes: boolean }> {
  const response = await fetch("/api/v1/session", {
    credentials: "include",
    cache: "no-store",
    signal: timeLimit(),
  });
  if (!response.ok) throw new Error("Status check failed");
  const { initialized, emailCodes } = (await response.json()) as Schemas["SessionResponseDto"];
  return { initialized, emailCodes: emailCodes === true };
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

export async function startMfaSetup(apiFetch: ApiFetch, currentPassword: string): Promise<MfaSetup> {
  const { data } = await apiFetch<MfaSetup>("/api/v1/auth/mfa/setup", { method: "POST", body: { currentPassword } });
  return data;
}

export async function verifyMfa(apiFetch: ApiFetch, code: string): Promise<MfaEnabled> {
  const { data } = await apiFetch<MfaEnabled>("/api/v1/auth/mfa/verify", { method: "POST", body: { code } });
  return data;
}

/** Turns off one's own two-step sign-in; this session goes on with a new token and every other one ends. */
export async function disableMfa(apiFetch: ApiFetch, stepUp: OwnerStepUpInput): Promise<Schemas["MfaDisabledDto"]> {
  const { data } = await apiFetch<Schemas["MfaDisabledDto"]>("/api/v1/auth/mfa/disable", {
    method: "POST",
    body: stepUp,
  });
  return data;
}

/** New recovery codes in place of the old ones, shown once. */
export async function replaceRecoveryCodes(apiFetch: ApiFetch, stepUp: OwnerStepUpInput): Promise<string[]> {
  const { data } = await apiFetch<Schemas["MfaRecoveryCodesDto"]>("/api/v1/auth/mfa/recovery-codes", {
    method: "POST",
    body: stepUp,
  });
  return data.recoveryCodes;
}

/** Asks for a code by email. The answer is the same whether or not the address has an account. */
export async function requestEmailCode(
  apiFetch: ApiFetch,
  purpose: "sign-in" | "recovery",
  email: string,
): Promise<void> {
  await apiFetch(purpose === "sign-in" ? "/api/v1/auth/otp" : "/api/v1/auth/recovery", {
    method: "POST",
    body: { email },
  });
}

export async function checkSignInCode(apiFetch: ApiFetch, email: string, code: string): Promise<LoginResult> {
  const { data } = await apiFetch<LoginResult>("/api/v1/auth/otp/verify", { method: "POST", body: { email, code } });
  return data;
}

/** Changes the password and signs every session out; the person then signs in with it. */
export async function recoverPassword(apiFetch: ApiFetch, input: Schemas["RecoverPasswordRequest"]): Promise<void> {
  await apiFetch("/api/v1/auth/recovery/confirm", { method: "POST", body: input });
}
