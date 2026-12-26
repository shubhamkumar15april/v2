// Staff accounts API: list, create, branch access, enable/disable, password and MFA resets, sessions.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";
import type { OwnerStepUpInput } from "@/shared/ui/owner-step-up-fields";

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

export async function setUserBranches(
  apiFetch: ApiFetch,
  user: UserRow,
  branchIds: string[],
  stepUp: OwnerStepUpInput,
): Promise<void> {
  await apiFetch(`${userPath(user.id)}/branches`, {
    method: "PUT",
    ifMatch: user.version,
    body: { branchIds, ...stepUp },
  });
}

export async function setUserEnabled(apiFetch: ApiFetch, user: UserRow, enabled: boolean): Promise<void> {
  await apiFetch(userPath(user.id), {
    method: "PATCH",
    ifMatch: user.version,
    body: { status: enabled ? "active" : "disabled" },
  });
}

export async function renameUser(apiFetch: ApiFetch, user: UserRow, displayName: string): Promise<void> {
  await apiFetch(userPath(user.id), { method: "PATCH", ifMatch: user.version, body: { displayName } });
}

/** Owner only, with the Owner's own password. The person is signed out and signs in again with the new role. */
export async function setUserRole(
  apiFetch: ApiFetch,
  user: UserRow,
  role: string,
  stepUp: OwnerStepUpInput,
): Promise<void> {
  await apiFetch(userPath(user.id), { method: "PATCH", ifMatch: user.version, body: { role, ...stepUp } });
}

export async function resetUserPassword(
  apiFetch: ApiFetch,
  userId: string,
  stepUp: OwnerStepUpInput,
): Promise<components["schemas"]["UserPasswordResetDto"]> {
  const { data } = await apiFetch<components["schemas"]["UserPasswordResetDto"]>(`${userPath(userId)}/reset-password`, {
    method: "POST",
    body: stepUp,
  });
  return data;
}

export async function resetUserMfa(apiFetch: ApiFetch, userId: string, stepUp: OwnerStepUpInput): Promise<void> {
  await apiFetch(`${userPath(userId)}/mfa-reset`, { method: "POST", body: stepUp });
}

export async function listUserSessions(apiFetch: ApiFetch, userId: string): Promise<UserSession[]> {
  const { data } = await apiFetch<components["schemas"]["UserSessionsDto"]>(`${userPath(userId)}/sessions`);
  return data.items;
}

export async function revokeUserSession(apiFetch: ApiFetch, userId: string, sessionId: string): Promise<void> {
  await apiFetch(`${userPath(userId)}/sessions/${encodeURIComponent(sessionId)}/revoke`, { method: "POST" });
}
