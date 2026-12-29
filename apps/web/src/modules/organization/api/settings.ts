// Branch settings and audit log API for the organization module. Types come from the generated contract.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";
import type { OwnerStepUpInput } from "@/shared/ui/owner-step-up-fields";

export type BranchSettings = components["schemas"]["BranchSettingsDto"];
export type AuditEvent = components["schemas"]["AuditEventDto"];
export type AuditEventPage = components["schemas"]["AuditEventPageDto"];

export interface BranchSettingsChange {
  name: string;
  timeZone: string;
  currency: string;
  defaultCountryCode: string;
  financialYearStartMonth: number;
  /** The gym rules; null leaves them as they are. */
  policiesJson: string | null;
  /** Printed on invoices; blank clears it. */
  address?: string;
  /** The UPI ID the payment QR pays; blank turns the QR off. */
  upiVpa?: string;
  /** Shown in the payer's UPI app; blank falls back to the branch name. */
  upiPayeeName?: string;
}

/** The branch, its policies and preferences JSON, and connector status. */
export async function getSettings(apiFetch: ApiFetch): Promise<BranchSettings> {
  const { data } = await apiFetch<BranchSettings>("/api/v1/settings");
  return data;
}

/**
 * Saves branch fields and policies against the version the screen loaded. A new UPI ID or payee name needs `stepUp`,
 * because it decides who receives the desk's QR payments.
 */
export async function updateSettings(
  apiFetch: ApiFetch,
  version: number,
  change: BranchSettingsChange,
  stepUp?: OwnerStepUpInput,
): Promise<BranchSettings> {
  const { data } = await apiFetch<BranchSettings>("/api/v1/settings", {
    method: "PATCH",
    ifMatch: version,
    body: { ...change, ...stepUp },
  });
  return data;
}

/** Sets the UPI ID the desk's payment QR pays, and nothing else. */
export async function saveBranchUpi(apiFetch: ApiFetch, upiVpa: string, stepUp: OwnerStepUpInput): Promise<void> {
  const { data } = await apiFetch<BranchSettings>("/api/v1/settings", { fresh: true });
  await apiFetch<BranchSettings>("/api/v1/settings", {
    method: "PATCH",
    ifMatch: data.branch.version,
    body: { upiVpa, ...stepUp },
  });
}

export interface AuditQuery {
  entity?: string;
  q?: string;
  /** Every branch whose log the person may read, not only this one. */
  everywhere?: boolean;
  cursor?: string | null;
  limit: number;
}

/** One page of the branch audit log, newest first. */
export async function listAuditEvents(apiFetch: ApiFetch, query: AuditQuery): Promise<AuditEventPage> {
  const qs = new URLSearchParams();
  if (query.entity?.trim()) qs.set("entity", query.entity.trim());
  if (query.q) qs.set("q", query.q);
  if (query.everywhere) qs.set("scope", "organization");
  if (query.cursor) qs.set("cursor", query.cursor);
  qs.set("limit", String(query.limit));
  const { data } = await apiFetch<AuditEventPage>(`/api/v1/audit?${qs.toString()}`);
  return data;
}
