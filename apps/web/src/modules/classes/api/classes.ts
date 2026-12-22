// Classes, bookings and attendance API. Types come from the generated contract. Booking creation and check-ins are
// still served by the BFF; their responses have no contract schema yet, so their types are declared here.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";
import { withWriteAttempt } from "@/shared/api/write-attempt";

export type GymClass = components["schemas"]["ClassDto"];
export type ClassSummary = components["schemas"]["ClassSummaryDto"];
export type ClassPage = components["schemas"]["ClassPageDto"];
export type Booking = components["schemas"]["BookingDto"];
export type BookingCancelled = components["schemas"]["BookingCancelledDto"];
export type Attendance = components["schemas"]["AttendanceDto"];
export type AttendancePage = components["schemas"]["AttendancePageDto"];

export interface ClassQuery {
  limit?: number;
  from?: string;
  to?: string;
  trainerId?: string;
  cursor?: string | null;
}

export interface ClassFields {
  name?: string;
  trainerId?: string | null;
  startsAt?: string;
  endsAt?: string;
  capacity?: number;
  deliveryMode?: string;
  meetingUrl?: string | null;
  location?: string | null;
}

export interface BookingCreated {
  status: string;
  waitlistPosition: number | null;
}

export interface AttendanceQuery {
  limit: number;
  from?: string;
  to?: string;
  source?: string;
  memberId?: string;
  q?: string;
  cursor?: string | null;
}

export async function listClasses(apiFetch: ApiFetch, query: ClassQuery = {}): Promise<ClassPage> {
  const qs = new URLSearchParams();
  if (query.limit) qs.set("limit", String(query.limit));
  if (query.from) qs.set("from", query.from);
  if (query.to) qs.set("to", query.to);
  if (query.trainerId) qs.set("trainerId", query.trainerId);
  if (query.cursor) qs.set("cursor", query.cursor);
  const suffix = qs.size ? `?${qs.toString()}` : "";
  const { data } = await apiFetch<ClassPage>(`/api/v1/classes${suffix}`);
  return data;
}

/** The class and its ETag (needed for edits). */
export async function getClass(apiFetch: ApiFetch, id: string): Promise<{ item: GymClass; etag: string | null }> {
  const { data, etag } = await apiFetch<GymClass>(`/api/v1/classes/${encodeURIComponent(id)}`);
  return { item: data, etag };
}

export async function listClassBookings(apiFetch: ApiFetch, id: string): Promise<Booking[]> {
  const { data } = await apiFetch<components["schemas"]["BookingListDto"]>(
    `/api/v1/classes/${encodeURIComponent(id)}/bookings`,
  );
  return data.items;
}

export async function createClass(apiFetch: ApiFetch, fields: ClassFields): Promise<GymClass> {
  const { data } = await apiFetch<GymClass>("/api/v1/classes", { method: "POST", body: fields });
  return data;
}

export async function updateClass(
  apiFetch: ApiFetch,
  id: string,
  ifMatch: string | number,
  fields: ClassFields,
): Promise<GymClass> {
  const { data } = await apiFetch<GymClass>(`/api/v1/classes/${encodeURIComponent(id)}`, {
    method: "PATCH",
    ifMatch,
    body: fields,
  });
  return data;
}

export async function cancelClass(apiFetch: ApiFetch, id: string): Promise<void> {
  await apiFetch(`/api/v1/classes/${encodeURIComponent(id)}/cancel`, { method: "POST" });
}

export async function bookClass(apiFetch: ApiFetch, classId: string, memberId: string): Promise<BookingCreated> {
  const body = { classId, memberId };
  const { data } = await withWriteAttempt("POST /bookings", body, (idempotencyKey) =>
    apiFetch<BookingCreated>("/api/v1/bookings", { method: "POST", idempotencyKey, body }),
  );
  return data;
}

export async function cancelBooking(apiFetch: ApiFetch, id: string): Promise<BookingCancelled> {
  const { data } = await apiFetch<BookingCancelled>(`/api/v1/bookings/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
  });
  return data;
}

export async function listAttendance(apiFetch: ApiFetch, query: AttendanceQuery): Promise<AttendancePage> {
  const qs = new URLSearchParams({ limit: String(query.limit) });
  if (query.from) qs.set("from", query.from);
  if (query.to) qs.set("to", query.to);
  if (query.source) qs.set("source", query.source);
  if (query.memberId) qs.set("memberId", query.memberId);
  if (query.q) qs.set("q", query.q);
  if (query.cursor) qs.set("cursor", query.cursor);
  const { data } = await apiFetch<AttendancePage>(`/api/v1/attendance?${qs.toString()}`);
  return data;
}
