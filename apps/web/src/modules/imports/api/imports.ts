// Member CSV import API (served by the CsvImport module in .NET). Types come from the generated contract
// (packages/api-contract/openapi.json), never hand-written.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type ImportPreview = components["schemas"]["ImportPreviewDto"];
export type ImportApplied = components["schemas"]["ImportAppliedDto"];

/**
 * Validates raw CSV text and stores a two-hour preview. The body is text/csv, which `apiFetch` (JSON only) cannot
 * send, so this posts directly with the session cookie and CSRF token. Previews change no records, so the read cache
 * stays valid.
 */
export async function previewMemberImport(csv: string, csrfToken: string | null): Promise<ImportPreview> {
  const headers = new Headers({ "Content-Type": "text/csv", Accept: "application/json" });
  if (csrfToken) headers.set("X-CSRF-TOKEN", csrfToken);
  const res = await fetch("/api/v1/imports/members/preview", {
    method: "POST",
    credentials: "include",
    headers,
    body: csv,
  });
  if (!res.ok) {
    const problem = (await res.json().catch(() => null)) as { detail?: string; title?: string } | null;
    throw new Error(problem?.detail ?? problem?.title ?? `Preview failed (${res.status}).`);
  }
  return (await res.json()) as ImportPreview;
}

/** Creates the preview's valid members (Owner). Retrying with the same preview replays the first result. */
export async function applyMemberImport(apiFetch: ApiFetch, preview: ImportPreview): Promise<ImportApplied> {
  const { data } = await apiFetch<ImportApplied>(`/api/v1/imports/${encodeURIComponent(preview.previewId)}/apply`, {
    method: "POST",
    idempotencyKey: `imp-apply-${preview.previewId}`,
    body: { confirm: true, expectedValidRowCount: preview.validRowCount },
  });
  return data;
}
