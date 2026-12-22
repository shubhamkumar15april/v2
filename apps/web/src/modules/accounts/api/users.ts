// Staff accounts API: list, create, branch access, enable/disable, password and MFA resets, sessions.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type UserRow = components["schemas"]["UserListItemDto"];
export type UserPage = components["schemas"]["UserPageDto"];
export type UserSession = components["schemas"]["UserSessionDto"];
export type NewUser = components["schemas"]["CreateUserRequest"];
export type CreatedUser = components["schemas"]["UserCreatedDto"];

export interface UserQuery {
  limit: number;
  allBranches?: boolean;
  q?: string;
  cursor?: string | null;
}

const userPath = (id: string) => `/api/v1/users/${encodeURIComponent(id)}`;

export async function listUsers(apiFetch: ApiFetch, query: UserQuery): Promise<UserPage> {
  const qs = new URLSearchParams({ limit: String(query.limit) });
  if (query.cursor) qs.set("cursor", query.cursor);
  if (query.allBranches) qs.set("scope", "all");
  if (query.q) qs.set("q", query.q);
  const { data } = await apiFetch<UserPage>(`/api/v1/users?${qs.toString()}`);
  return data;
}

export async function createUser(apiFetch: ApiFetch, input: NewUser): Promise<CreatedUser> {
  const { data } = await apiFetch<CreatedUser>("/api/v1/users", { method: "POST", body: input });
  return data;
}

export async function setUserBranches(apiFetch: ApiFetch, user: UserRow, branchIds: string[]): Promise<void> {
  await apiFetch(`${userPath(user.id)}/branches`, { method: "PUT", ifMatch: user.version, body: { branchIds } });
}

export async function setUserEnabled(apiFetch: ApiFetch, userId: string, enabled: boolean): Promise<void> {
  await apiFetch(`${userPath(userId)}/status`, { method: "PUT", body: { status: enabled ? "active" : "disabled" } });
}

export async function resetUserPassword(apiFetch: ApiFetch, userId: string): Promise<string> {
  const { data } = await apiFetch<components["schemas"]["UserPasswordResetDto"]>(`${userPath(userId)}/reset-password`, {
    method: "POST",
  });
  return data.temporaryPassword;
}

/** Owner step-up: the caller's password plus a TOTP (6 digits) or recovery code, when they have MFA. */
export async function resetUserMfa(
  apiFetch: ApiFetch,
  userId: string,
  currentPassword: string,
  code: string,
): Promise<void> {
  await apiFetch(`${userPath(userId)}/mfa-reset`, {
    method: "POST",
    body: {
      currentPassword,
      ...(code ? (/^\d{6}$/.test(code) ? { totpCode: code } : { recoveryCode: code }) : {}),
    },
  });
}

export async function listUserSessions(apiFetch: ApiFetch, userId: string): Promise<UserSession[]> {
  const { data } = await apiFetch<components["schemas"]["UserSessionsDto"]>(`${userPath(userId)}/sessions`);
  return data.items;
}

export async function revokeUserSession(apiFetch: ApiFetch, userId: string, sessionId: string): Promise<void> {
  await apiFetch(`${userPath(userId)}/sessions/${encodeURIComponent(sessionId)}/revoke`, { method: "POST" });
}
