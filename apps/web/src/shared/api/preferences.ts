// Workspace preferences: the branch defaults (owners) and the signed-in user's personal override.
// Shared code reaches the API through shared/api like modules do through their api/ folders (architecture review AR-06).
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type MyPreferences = components["schemas"]["MyPreferencesDto"];

/** GET /me/preferences: the branch defaults plus this user's override, both as JSON text. */
export async function getMyPreferences(apiFetch: ApiFetch): Promise<MyPreferences> {
  const { data } = await apiFetch<MyPreferences>("/api/v1/me/preferences");
  return data;
}

/** PUT /me/preferences: saves this user's personal override. */
export async function saveMyPreferences(apiFetch: ApiFetch, preferencesJson: string): Promise<void> {
  await apiFetch("/api/v1/me/preferences", { method: "PUT", body: { preferencesJson } });
}

/** PUT /me/preferences with null: drops this user's override, back to the branch defaults. */
export async function resetMyPreferences(apiFetch: ApiFetch): Promise<void> {
  await apiFetch("/api/v1/me/preferences", { method: "PUT", body: { preferencesJson: null } });
}

/** PATCH /settings: saves the branch defaults (owners), against the settings version read just before. */
export async function saveBranchPreferences(apiFetch: ApiFetch, preferencesJson: string): Promise<void> {
  const { etag } = await apiFetch("/api/v1/settings", { fresh: true });
  await apiFetch("/api/v1/settings", { method: "PATCH", ifMatch: etag ?? undefined, body: { preferencesJson } });
}
