"use client";

import { useApiRead } from "@/shared/api/use-api-read";
import type { ApiFetch } from "@/shared/auth/session-context";
import { getLead, type LeadDetail } from "../api/leads";

/** One lead by id, with the members who share its phone number. */
export function useLead(
  leadId: string,
  read: (apiFetch: ApiFetch) => Promise<LeadDetail> = (api) => getLead(api, leadId),
): { lead: LeadDetail | null; loading: boolean; error: string | null } {
  const result = useApiRead(leadId ? `lead/${leadId}` : null, read, "Could not load the enquiry.");
  return { lead: result.data, loading: result.loading, error: result.error };
}
