import { useCallback, type Dispatch, type SetStateAction } from "react";
import { holdsSeat } from "../demo-desk";
import type { DemoActionResult } from "./context";
import type { DemoBooking, DemoClass, DemoClassDeliveryMode, DemoState } from "../types";

function normalizeDemoClassDelivery(
  deliveryMode: DemoClassDeliveryMode | undefined,
  meetingUrl: string | null | undefined,
  location: string | null | undefined,
): DemoActionResult<{ deliveryMode: DemoClassDeliveryMode; meetingUrl: string | null; location: string | null }> {
  const mode: DemoClassDeliveryMode = deliveryMode ?? "in_person";
  const trimmedUrl = meetingUrl?.trim() || null;
  const trimmedLocation = location?.trim() || null;

  if (mode === "in_person") {
    return {
      ok: true,
      data: { deliveryMode: mode, meetingUrl: null, location: trimmedLocation },
    };
  }

  if (!trimmedUrl) {
    return { ok: false, error: "Meeting URL is required for Google Meet, Zoom, and Hybrid classes." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmedUrl);
  } catch {
    return { ok: false, error: "Meeting URL must be a valid https:// link." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Meeting URL must use https://." };
  }
  const host = parsed.hostname.toLowerCase();
  if (mode === "google_meet" && host !== "meet.google.com" && !host.endsWith(".meet.google.com")) {
    return { ok: false, error: "Google Meet classes must use a meet.google.com link." };
  }
  if (
    mode === "zoom" &&
    host !== "zoom.us" &&
    !host.endsWith(".zoom.us") &&
    host !== "zoom.com" &&
    !host.endsWith(".zoom.com")
  ) {
    return { ok: false, error: "Zoom classes must use a zoom.us or zoom.com link." };
  }

  return {
    ok: true,
    data: {
      deliveryMode: mode,
      meetingUrl: trimmedUrl,
      location: mode === "hybrid" ? trimmedLocation : null,
    },
  };
}

/** Another class the trainer already teaches at that time. */
function trainerOverlap(
  classes: DemoClass[],
  trainerId: string,
  slot: { id?: string; startsAt: string; endsAt: string },
): DemoClass | undefined {
  return classes.find(
    (c) =>
      c.id !== slot.id &&
      c.status === "scheduled" &&
      c.trainerId === trainerId &&
      c.startsAt < slot.endsAt &&
      c.endsAt > slot.startsAt,
  );
}

/** Classes and their bookings. */
export function useDemoClasses(state: DemoState, setState: Dispatch<SetStateAction<DemoState>>) {
  const createClass = useCallback(
    (input: {
      name: string;
      trainerId: string | null;
      startsAt: string;
      endsAt: string;
      capacity: number;
      deliveryMode?: DemoClassDeliveryMode;
      meetingUrl?: string | null;
      location?: string | null;
    }): DemoActionResult<DemoClass> => {
      if (!input.name.trim() || input.capacity <= 0 || input.endsAt <= input.startsAt) {
        return { ok: false, error: "Provide valid class name, end > start, and capacity > 0." };
      }
      const normalized = normalizeDemoClassDelivery(input.deliveryMode, input.meetingUrl, input.location);
      if (!normalized.ok || !normalized.data) {
        return { ok: false, error: normalized.error };
      }
      if (input.trainerId) {
        const overlap = trainerOverlap(state.classes, input.trainerId, input);
        if (overlap) {
          return { ok: false, error: `Trainer already assigned to '${overlap.name}' in this slot.` };
        }
      }
      const created: DemoClass = {
        id: `cls_${Date.now()}`,
        name: input.name.trim(),
        trainerId: input.trainerId || null,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        capacity: input.capacity,
        status: "scheduled",
        deliveryMode: normalized.data.deliveryMode,
        meetingUrl: normalized.data.meetingUrl,
        location: normalized.data.location,
      };
      setState((prev) => ({ ...prev, classes: [...prev.classes, created] }));
      return { ok: true, data: created };
    },
    [state.classes, setState],
  );

  const updateClassDelivery = useCallback(
    (input: {
      classId: string;
      deliveryMode: DemoClassDeliveryMode;
      meetingUrl?: string | null;
      location?: string | null;
    }): DemoActionResult<DemoClass> => {
      const target = state.classes.find((c) => c.id === input.classId);
      if (!target) return { ok: false, error: "Class not found." };
      const normalized = normalizeDemoClassDelivery(input.deliveryMode, input.meetingUrl, input.location);
      if (!normalized.ok || !normalized.data) {
        return { ok: false, error: normalized.error };
      }
      const updated: DemoClass = {
        ...target,
        deliveryMode: normalized.data.deliveryMode,
        meetingUrl: normalized.data.meetingUrl,
        location: normalized.data.location,
      };
      setState((prev) => ({
        ...prev,
        classes: prev.classes.map((c) => (c.id === input.classId ? updated : c)),
      }));
      return { ok: true, data: updated };
    },
    [state.classes, setState],
  );

  const assignClassTrainer = useCallback(
    (classId: string, trainerId: string | null): DemoActionResult<void> => {
      const target = state.classes.find((c) => c.id === classId);
      if (!target) return { ok: false, error: "Class not found." };
      const overlap = trainerId ? trainerOverlap(state.classes, trainerId, target) : undefined;
      if (overlap) return { ok: false, error: `Trainer already assigned to '${overlap.name}' in this slot.` };
      setState((prev) => ({
        ...prev,
        classes: prev.classes.map((c) => (c.id === classId ? { ...c, trainerId } : c)),
      }));
      return { ok: true };
    },
    [state.classes, setState],
  );

  const bookClass = useCallback(
    (classId: string, memberId: string): DemoActionResult<DemoBooking> => {
      const cls = state.classes.find((c) => c.id === classId && c.status === "scheduled");
      if (!cls) return { ok: false, error: "Class is unavailable." };
      const existing = state.bookings.find(
        (b) => b.classId === classId && b.memberId === memberId && (holdsSeat(b) || b.status === "waitlisted"),
      );
      if (existing) return { ok: true, data: existing };

      const classDate = cls.startsAt.slice(0, 10);
      const hasCoverage = state.memberships.some(
        (m) =>
          m.memberId === memberId &&
          (m.status === "active" || m.status === "scheduled") &&
          m.startDate <= classDate &&
          m.endDate >= classDate,
      );
      if (!hasCoverage) {
        return { ok: false, error: "Member lacks an active/scheduled membership covering class date." };
      }

      const bookedCount = state.bookings.filter((b) => b.classId === classId && holdsSeat(b)).length;
      const maxWait = state.bookings
        .filter((b) => b.classId === classId && b.waitlistSeq !== null)
        .reduce((max, b) => Math.max(max, b.waitlistSeq ?? 0), 0);

      const booking: DemoBooking = {
        id: `bkg_${Date.now()}`,
        classId,
        memberId,
        status: bookedCount < cls.capacity ? "booked" : "waitlisted",
        waitlistSeq: bookedCount < cls.capacity ? null : maxWait + 1,
        skipReason: null,
        lateCancel: false,
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({ ...prev, bookings: [...prev.bookings, booking] }));
      return { ok: true, data: booking };
    },
    [state.classes, state.bookings, state.memberships, setState],
  );

  const cancelBooking = useCallback(
    (bookingId: string): DemoActionResult<void> => {
      const target = state.bookings.find((b) => b.id === bookingId);
      const cls = state.classes.find((c) => c.id === target?.classId);
      if (!target || !cls) return { ok: false, error: "Booking not found." };

      const wasBooked = target.status === "booked";
      const classDate = cls.startsAt.slice(0, 10);
      const lateCancel = new Date(cls.startsAt).getTime() - Date.now() < 2 * 60 * 60 * 1000;

      setState((prev) => {
        const updated = prev.bookings.map((b) =>
          b.id === bookingId ? { ...b, status: "cancelled" as const, lateCancel } : b,
        );

        if (!wasBooked) {
          return { ...prev, bookings: updated };
        }

        const waitlisted = updated
          .filter((b) => b.classId === cls.id && b.status === "waitlisted")
          .sort((a, b) => (a.waitlistSeq ?? 0) - (b.waitlistSeq ?? 0));

        let promoted = false;
        const skippedIds = new Set<string>();
        let promotedId: string | null = null;

        for (const candidate of waitlisted) {
          if (promoted) break;
          const mem = prev.members.find((m) => m.id === candidate.memberId);
          const eligible =
            mem?.status !== "anonymized" &&
            prev.memberships.some(
              (m) =>
                m.memberId === candidate.memberId &&
                (m.status === "active" || m.status === "scheduled") &&
                m.startDate <= classDate &&
                m.endDate >= classDate,
            );
          if (eligible) {
            promoted = true;
            promotedId = candidate.id;
          } else {
            skippedIds.add(candidate.id);
          }
        }

        return {
          ...prev,
          bookings: updated.map((b) => {
            if (b.id === promotedId) {
              return { ...b, status: "booked", waitlistSeq: null };
            }
            if (skippedIds.has(b.id)) {
              return { ...b, status: "skipped", skipReason: "No active covering membership" };
            }
            return b;
          }),
        };
      });

      return { ok: true };
    },
    [state.bookings, state.classes, setState],
  );

  const cancelClass = useCallback(
    (classId: string): DemoActionResult<void> => {
      setState((prev) => ({
        ...prev,
        classes: prev.classes.map((c) => (c.id === classId ? { ...c, status: "cancelled" } : c)),
        bookings: prev.bookings.map((b) =>
          b.classId === classId && (b.status === "booked" || b.status === "waitlisted")
            ? { ...b, status: "cancelled" }
            : b,
        ),
      }));
      return { ok: true };
    },
    [setState],
  );

  return { createClass, updateClassDelivery, assignClassTrainer, bookClass, cancelBooking, cancelClass };
}
