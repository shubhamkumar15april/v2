"use client";

import React from "react";
import { holdsSeat } from "@/demo/demo-desk";
import { useDemoStore } from "@/demo/demo-store";
import { dayInZone } from "@/shared/lib/zoned-time";
import { bookingAnswer } from "../../lib/booking-answer";
import { useClassDates } from "../../lib/use-class-dates";
import { ClassesFrame, type ClassesView } from "./classes-frame";
import { DatedClasses, type ClassDisplayItem } from "./shared";

export function DemoClassesView({ view }: { view: ClassesView }) {
  const { state, assignClassTrainer, bookClass } = useDemoStore();
  const dates = useClassDates(state.todayGymDay, view);

  const displayItems: ClassDisplayItem[] = state.classes
    .filter((cls) => dates.days.includes(dayInZone(new Date(cls.startsAt), state.branch.timeZone)))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((cls) => ({
      id: cls.id,
      name: cls.name,
      trainerId: cls.trainerId,
      version: 1,
      trainerName: state.trainers.find((t) => t.id === cls.trainerId)?.name ?? "Unassigned",
      startsAt: cls.startsAt,
      endsAt: cls.endsAt,
      capacity: cls.capacity,
      status: cls.status,
      deliveryMode: cls.deliveryMode ?? "in_person",
      meetingUrl: cls.meetingUrl ?? null,
      location: cls.location ?? null,
      bookedCount: state.bookings.filter((b) => b.classId === cls.id && holdsSeat(b)).length,
      waitlistCount: state.bookings.filter((b) => b.classId === cls.id && b.status === "waitlisted").length,
    }));

  return (
    <ClassesFrame tab={view} onModeChange={dates.setMode}>
      <DatedClasses
        view={view}
        dates={dates}
        assignments={{
          trainers: state.trainers,
          onAssignTrainer: async (cls, trainerId) => {
            const res = assignClassTrainer(cls.id, trainerId);
            return res.ok ? null : (res.error ?? "The trainer was not saved.");
          },
          onBookMember: async (cls, memberId) => {
            const res = bookClass(cls.id, memberId);
            if (!res.ok || !res.data) return { error: res.error ?? "Booking failed." };
            return { message: bookingAnswer(cls.name, res.data.status, res.data.waitlistSeq) };
          },
        }}
        loaded={displayItems}
        now={Date.parse(`${state.todayGymDay}T00:00:00Z`)}
      >
        {(show) => show(displayItems)}
      </DatedClasses>
    </ClassesFrame>
  );
}
