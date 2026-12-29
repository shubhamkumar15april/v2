// My Account: the signed-in person's own details, proven email address and signed-in devices.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type Account = Schemas["AccountDto"];

export async function getAccount(apiFetch: ApiFetch): Promise<Account> {
  return (await apiFetch<Account>("/api/v1/me/account")).data;
}

export async function renameMyself(apiFetch: ApiFetch, version: number, displayName: string): Promise<void> {
  await apiFetch("/api/v1/me/account", { method: "PATCH", ifMatch: version, body: { displayName } });
}

export async function endOwnSession(apiFetch: ApiFetch, sessionId: string): Promise<void> {
  await apiFetch(`/api/v1/me/sessions/${encodeURIComponent(sessionId)}/revoke`, { method: "POST" });
}

export async function sendVerificationCode(apiFetch: ApiFetch): Promise<void> {
  await apiFetch("/api/v1/me/email-verification", { method: "POST" });
}

export async function confirmEmail(apiFetch: ApiFetch, code: string): Promise<void> {
  await apiFetch("/api/v1/me/email-verification/confirm", { method: "POST", body: { code } });
}
