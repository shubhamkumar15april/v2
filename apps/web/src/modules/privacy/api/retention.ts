// Retention and privacy-export API for the privacy module: the only place its screens learn URLs and response shapes.
// Types come from the generated contract (packages/api-contract/openapi.json), never hand-written.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import type { ApiFetch } from "@/shared/auth/session-context";

export type RetentionDuePage = components["schemas"]["RetentionDuePageDto"];
type RetentionWipe = components["schemas"]["RetentionWipeDto"];
export type PrivacyExport = components["schemas"]["PrivacyExportDto"];

/** Owner step-up fields: the current password plus, when MFA is on, an authenticator or recovery code. */
export interface OwnerStepUp {
  currentPassword: string;
  totpCode?: string;
  recoveryCode?: string;
}

/** One page of members whose health records are due for erasure, by member code. */
export async function listRetentionDue(apiFetch: ApiFetch, cursor: string | null): Promise<RetentionDuePage> {
  const { data } = await apiFetch<RetentionDuePage>(`/api/v1/retention/due${toQueryString({ cursor })}`);
  return data;
}

export async function confirmRetentionDelete(
  apiFetch: ApiFetch,
  memberIds: string[],
  stepUp: OwnerStepUp,
): Promise<number> {
  const { data } = await apiFetch<RetentionWipe>("/api/v1/retention/confirm-delete", {
    method: "POST",
    body: { memberIds, ...stepUp },
  });
  return data.wipedAssessmentCount;
}

export async function createLegalHold(apiFetch: ApiFetch, memberId: string, reason: string): Promise<void> {
  await apiFetch("/api/v1/retention/legal-holds", { method: "POST", body: { memberId, reason } });
}

export async function preparePrivacyExport(apiFetch: ApiFetch, memberId: string): Promise<PrivacyExport> {
  const { data } = await apiFetch<PrivacyExport>(`/api/v1/members/${encodeURIComponent(memberId)}/privacy-export`, {
    method: "POST",
    body: {},
  });
  return data;
}

/** The one-hour CSV download link for a prepared export (opened by the browser, not fetched). */
export function privacyExportUrl(token: string): string {
  return `/api/v1/privacy-exports/${encodeURIComponent(token)}`;
}
