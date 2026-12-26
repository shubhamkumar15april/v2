// Desk actions of the demo store as pure steps: each takes the state and returns the next one, or why it was refused.
// Screens run them with `useDemoStore().apply`. Rules and messages match the server's.
import { formatDate } from "@/shared/lib/format";
import type { PersonDetails } from "@/shared/lib/person-details";
import type { DemoState } from "./types";

export type DemoStep<T = undefined> = { ok: true; state: DemoState; data: T } | { ok: false; error: string };

export const refuse = (error: string) => ({ ok: false as const, error });
export const done = (state: DemoState) => ({ ok: true as const, state, data: undefined });

/** Bookings that hold a seat, as in the server's `seatStatuses`. */
export const holdsSeat = (booking: { status: string }) => ["booked", "attended", "no_show"].includes(booking.status);

export type AttendanceMark = "attended" | "no_show" | "booked";

/** WF-35: who came to the class; `booked` takes a mark back. */
export function markAttendance(
  state: DemoState,
  classId: string,
  marks: { bookingId: string; status: AttendanceMark }[],
): DemoStep {
  const cls = state.classes.find((c) => c.id === classId);
  if (!cls || cls.status !== "scheduled") return refuse("Class is cancelled.");
  if (new Date(cls.startsAt).getTime() > Date.now())
    return refuse("Attendance can be marked once the class has started.");
  const byId = new Map(marks.map((m) => [m.bookingId, m.status]));
  return done({
    ...state,
    bookings: state.bookings.map((b) =>
      b.classId === classId && holdsSeat(b) && byId.has(b.id) ? { ...b, status: byId.get(b.id)! } : b,
    ),
  });
}

/** WF-04: marks a member who has left inactive, or brings them back. */
export function setMemberStatus(state: DemoState, memberId: string, status: "active" | "inactive"): DemoStep {
  const running = state.memberships.some(
    (m) =>
      m.memberId === memberId &&
      (m.status === "frozen" || m.status === "scheduled" || (m.status === "active" && m.endDate >= state.todayGymDay)),
  );
  if (status === "inactive" && running) return refuse("Cancel the member's membership before marking them inactive.");
  return done({
    ...state,
    members: state.members.map((m) => (m.id === memberId && m.status !== "anonymized" ? { ...m, status } : m)),
  });
}

export function updateMember(
  state: DemoState,
  memberId: string,
  values: {
    firstName: string;
    lastName: string;
    phone: string | null;
    email: string | null;
    notes: string | null;
    details?: PersonDetails;
  },
): DemoStep {
  if (!values.firstName || !values.lastName) return refuse("First and last name are required.");
  if (!values.phone) return refuse("Mobile number is required.");
  if (!values.email) return refuse("Email is required.");
  if (state.members.some((m) => m.id !== memberId && m.status !== "anonymized" && m.phone === values.phone))
    return refuse("Another member already uses this phone number.");
  const { firstName, lastName, phone, email, notes, details } = values;
  return done({
    ...state,
    members: state.members.map((m) =>
      m.id === memberId ? { ...m, firstName, lastName, phone, email, notes, details: details ?? m.details } : m,
    ),
  });
}

/** Edit mode on a trainer: name, specialty and contact details. */
export function updateTrainer(
  state: DemoState,
  trainerId: string,
  values: { name: string; specialty: string; phone: string; email: string },
): DemoStep {
  if (!values.name) return refuse("Trainer name is required.");
  return done({ ...state, trainers: state.trainers.map((t) => (t.id === trainerId ? { ...t, ...values } : t)) });
}

/** Edit mode on a plan: its name and description. */
export function renamePlan(state: DemoState, planId: string, values: { name: string; description: string }): DemoStep {
  if (!values.name) return refuse("Plan name is required.");
  return done({ ...state, plans: state.plans.map((p) => (p.id === planId ? { ...p, ...values } : p)) });
}

/** WF-18: the demo keeps the choice; nothing renews by itself here. */
export function setAutoRenew(state: DemoState, membershipId: string, autoRenew: boolean): DemoStep {
  return done({
    ...state,
    memberships: state.memberships.map((m) => (m.id === membershipId ? { ...m, autoRenew } : m)),
  });
}

/** Calls off a freeze planned for a later day; the membership has not changed yet, so its end date stays. */
export function callOffFreeze(state: DemoState, membershipId: string): DemoStep {
  const freeze = state.freezes.find((f) => f.membershipId === membershipId && f.status === "scheduled");
  if (!freeze) return refuse("No active freeze found for this membership.");
  return done({
    ...state,
    freezes: state.freezes.map((f) => (f.id === freeze.id ? { ...f, status: "cancelled" } : f)),
    membershipEvents: [
      {
        id: `me_${Date.now()}`,
        membershipId,
        type: "freeze_cancelled",
        occurredOn: state.todayGymDay,
        detail: `Freeze planned for ${formatDate(freeze.startDate)} called off`,
        createdAt: new Date().toISOString(),
      },
      ...state.membershipEvents,
    ],
  });
}
