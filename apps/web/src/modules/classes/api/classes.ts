// Classes, bookings and attendance API. Types come from the generated contract. Booking creation and check-ins are
// still served by the BFF; their responses have no contract schema yet, so their types are declared here.
import type { components } from "@/generated/api-schema";
import type { PageRead } from "@/shared/api/use-screen-read";
import type { ApiFetch } from "@/shared/auth/session-context";
import { withWriteAttempt } from "@/shared/api/write-attempt";

export type GymClass = components["schemas"]["ClassDto"];
export type ClassDetail = components["schemas"]["ClassDetailDto"];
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

function classListQuery(query: ClassQuery, include?: string): string {
  const qs = new URLSearchParams();
  if (query.limit) qs.set("limit", String(query.limit));
  if (query.from) qs.set("from", query.from);
  if (query.to) qs.set("to", query.to);
  if (query.trainerId) qs.set("trainerId", query.trainerId);
  if (query.cursor) qs.set("cursor", query.cursor);
  if (include) qs.set("include", include);
  return qs.size ? `?${qs.toString()}` : "";
}

export async function listClasses(apiFetch: ApiFetch, query: ClassQuery = {}): Promise<ClassPage> {
  const { data } = await apiFetch<ClassPage>(`/api/v1/classes${classListQuery(query)}`);
  return data;
}

/** What the Classes page opens with: the schedule and the trainers' names. */
export type ClassesWorkspace = PageRead<"classes", components["schemas"]["ClassPageDto"]>;
export const classesWorkspaceUrl = (query: ClassQuery) => `/api/v1/classes${classListQuery(query, "trainers")}`;

/** The class with its bookings and waitlist, and its ETag (needed for edits). */
export async function getClass(apiFetch: ApiFetch, id: string): Promise<{ item: ClassDetail; etag: string | null }> {
  const { data, etag } = await apiFetch<ClassDetail>(`/api/v1/classes/${encodeURIComponent(id)}`);
  return { item: data, etag };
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

export async function cancelClass(apiFetch: ApiFetch, id: string, ifMatch: string | number): Promise<void> {
  await apiFetch(`/api/v1/classes/${encodeURIComponent(id)}`, {
    method: "PATCH",
    ifMatch,
    body: { status: "cancelled" },
  });
}

export type AttendanceMark = NonNullable<components["schemas"]["PatchClassRequest"]["attendance"]>[number];

/** WF-35: who came to a class that has started. Only the bookings sent change; `booked` takes a mark back. */
export async function markAttendance(
  apiFetch: ApiFetch,
  classId: string,
  ifMatch: string | number,
  attendance: AttendanceMark[],
): Promise<void> {
  await apiFetch(`/api/v1/classes/${encodeURIComponent(classId)}`, { method: "PATCH", ifMatch, body: { attendance } });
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

function attendanceQuery(query: AttendanceQuery): string {
  const qs = new URLSearchParams({ limit: String(query.limit) });
  if (query.from) qs.set("from", query.from);
  if (query.to) qs.set("to", query.to);
  if (query.source) qs.set("source", query.source);
  if (query.memberId) qs.set("memberId", query.memberId);
  if (query.q) qs.set("q", query.q);
  if (query.cursor) qs.set("cursor", query.cursor);
  return qs.toString();
}

export async function listAttendance(apiFetch: ApiFetch, query: AttendanceQuery): Promise<AttendancePage> {
  const { data } = await apiFetch<AttendancePage>(`/api/v1/attendance?${attendanceQuery(query)}`);
  return data;
}

/** What the check-in desk opens with: the log, the door devices and the first members to pick from. */
export type AttendanceWorkspace = PageRead<"attendance", components["schemas"]["AttendancePageDto"]>;
export const attendanceWorkspaceUrl = (query: AttendanceQuery) =>
  `/api/v1/attendance?${attendanceQuery(query)}&include=biometrics,members`;
