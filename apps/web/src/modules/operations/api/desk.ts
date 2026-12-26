// Front-desk and staffing API (round 8 workflows): check-out, occupancy, complaints and shifts.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import type { PageRead } from "@/shared/api/use-screen-read";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type Occupancy = Schemas["OccupancyDto"];
export type Complaint = Schemas["ComplaintDto"];
export type NewComplaint = Schemas["CreateComplaintRequest"];
export type ComplaintChange = Schemas["UpdateComplaintRequest"];
export type Shift = Schemas["ShiftDto"];
export type ShiftPage = Schemas["ShiftPageDto"];
export type ComplaintPage = Schemas["ComplaintPageDto"];
export type NewShift = Schemas["CreateShiftRequest"];

export async function checkOut(apiFetch: ApiFetch, attendanceId: string): Promise<void> {
  await apiFetch(`/api/v1/check-ins/${encodeURIComponent(attendanceId)}/check-out`, { method: "POST", body: {} });
}

/** One page of complaints: open ones first, then those in progress, then the rest. */
export async function listComplaints(
  apiFetch: ApiFetch,
  { status, cursor }: { status?: string; cursor?: string | null },
): Promise<ComplaintPage> {
  const { data } = await apiFetch<ComplaintPage>(`/api/v1/complaints${toQueryString({ status, cursor })}`);
  return data;
}

export async function createComplaint(apiFetch: ApiFetch, input: NewComplaint): Promise<Complaint> {
  const { data } = await apiFetch<Complaint>("/api/v1/complaints", { method: "POST", body: input });
  return data;
}

export async function updateComplaint(
  apiFetch: ApiFetch,
  complaint: Complaint,
  change: ComplaintChange,
): Promise<Complaint> {
  const { data } = await apiFetch<Complaint>(`/api/v1/complaints/${encodeURIComponent(complaint.id)}`, {
    method: "PATCH",
    body: change,
    ifMatch: complaint.version,
  });
  return data;
}

/** One page of the shifts that overlap the period, by start time; the next page needs the same period. */
export async function listShifts(
  apiFetch: ApiFetch,
  { from, to, cursor }: { from: string; to: string; cursor?: string | null },
): Promise<ShiftPage> {
  const { data } = await apiFetch<ShiftPage>(`/api/v1/shifts${toQueryString({ from, to, cursor })}`);
  return data;
}

export async function createShift(apiFetch: ApiFetch, input: NewShift): Promise<Shift> {
  const { data } = await apiFetch<Shift>("/api/v1/shifts", { method: "POST", body: input });
  return data;
}

export async function deleteShift(apiFetch: ApiFetch, shiftId: string): Promise<void> {
  await apiFetch(`/api/v1/shifts/${encodeURIComponent(shiftId)}`, { method: "DELETE" });
}

export type StaffUser = Schemas["UserListItemDto"];

/** Active staff of this branch, for the shift form (the users list is management only). */
export const activeStaff = (users: Schemas["UserPageDto"]): StaffUser[] =>
  users.items.filter((u) => u.status === "active" && u.role !== "member");

export async function listStaff(apiFetch: ApiFetch): Promise<Schemas["UserPageDto"]> {
  const { data } = await apiFetch<Schemas["UserPageDto"]>("/api/v1/users?limit=100");
  return data;
}

/** What the Shifts page opens with: the roster and, for management, the staff to choose from. */
export type ShiftsWorkspace = PageRead<"shifts", Schemas["ShiftPageDto"]>;
export const shiftsWorkspaceUrl = (period: { from: string; to: string }) =>
  `/api/v1/shifts${toQueryString({ ...period, include: "staff" })}`;
