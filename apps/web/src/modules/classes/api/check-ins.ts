// Check-in API: desk check-ins and Management overrides (which bypass the access gate with a recorded reason).
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type CheckIn = components["schemas"]["CheckInDto"];

export async function checkInMember(apiFetch: ApiFetch, memberId: string, source = "desk"): Promise<CheckIn> {
  const { data } = await apiFetch<CheckIn>("/api/v1/check-ins", { method: "POST", body: { memberId, source } });
  return data;
}

export async function overrideCheckIn(apiFetch: ApiFetch, memberId: string, reason: string): Promise<CheckIn> {
  const { data } = await apiFetch<CheckIn>("/api/v1/check-ins", {
    method: "POST",
    body: { memberId, overrideReason: reason },
  });
  return data;
}
