"use client";

import { useCan } from "@/shared/auth/access";
import React from "react";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useApiPages, useApiRead } from "@/shared/api/use-api-read";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { Card } from "@/shared/ui/card";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { Skeleton, SkeletonCards, SkeletonRows } from "@/shared/ui/skeleton";
import { listTrainerPage, listTrainers } from "@/modules/catalog";
import { bookClass, classesWorkspaceUrl, listClasses, updateClass, type ClassesWorkspace } from "../../api/classes";
import { bookingAnswer } from "../../lib/booking-answer";
import { useClassDates, type ClassDates } from "../../lib/use-class-dates";
import { ClassesFrame, type ClassesView } from "./classes-frame";
import { DatedClasses, type ClassDisplayItem } from "./shared";

/** The most the API answers at once; a busier week or month has "Load more classes". */
const PAGE_LIMIT = 100;

/** Dated classes, as the schedule, assignments, or bookings and waitlists: the views share the dates and the read. */
/** The shape of what comes: a calendar, a list or cards. */
function ScheduleSkeleton({ view, mode }: { view: ClassesView; mode: ClassDates["mode"] }) {
  if (view === "schedule" && (mode === "week" || mode === "month")) {
    return (
      <div role="status" className="glass-panel overflow-hidden rounded-2xl border border-[var(--color-border)]">
        <span className="sr-only">Loading classes…</span>
        <div aria-hidden="true" className="grid grid-cols-7 divide-x divide-[var(--color-border)]">
          {[1, 2, 0, 1, 2, 1, 0].map((blocks, n) => (
            <div key={n} className="min-h-64 space-y-3 p-3">
              <Skeleton className="mx-auto mb-5 h-4 w-12 max-w-full" />
              {Array.from({ length: blocks }, (_, block) => (
                <Skeleton key={block} className="h-16" />
              ))}
            </div>
          ))}
        </div>
      </div>
    );
  }
  return view === "schedule" ? (
    <SkeletonCards label="classes" lines={2} />
  ) : (
    <Card>
      <SkeletonRows label="classes" />
    </Card>
  );
}

export function ServerClassesView({ view = "schedule" }: { view?: ClassesView }) {
  const { apiFetch } = useSession();
  const isDesk = useCan()("trainers.read");
  const todayIso = useBranchToday();
  const dates = useClassDates(todayIso, view);
  const range = { from: dates.days[0], to: dates.days.at(-1)!, limit: PAGE_LIMIT };
  const screen = useScreenRead<ClassesWorkspace>(classesWorkspaceUrl(range), "classes");
  const classes = useApiPages(
    `classes/${range.from}/${range.to}`,
    screen.pages("classes", (api, cursor) => listClasses(api, { ...range, cursor }), { main: true }),
    "Could not load the class schedule.",
  );
  // Names only, and a desk-only read: the schedule does not wait for it, and trainers do not send it.
  const trainers = useApiRead(
    isDesk ? "classes/trainers" : null,
    (api) => listTrainers(api, screen.pages("trainers", listTrainerPage)),
    "Could not load trainer names.",
  );
  const trainerName = (trainerId: string | null) => {
    if (!trainerId) return "Unassigned";
    const known = trainers.data?.find((t) => t.id === trainerId)?.name;
    // Trainers cannot read the trainer list: say that someone is assigned instead of "Unassigned".
    return known ?? "Trainer assigned";
  };

  const displayItems: ClassDisplayItem[] = classes.items.map((cls) => ({
    id: cls.id,
    name: cls.name,
    trainerId: cls.trainerId,
    trainerName: trainerName(cls.trainerId),
    version: cls.version,
    startsAt: cls.startsAt,
    endsAt: cls.endsAt,
    capacity: cls.capacity,
    status: cls.status,
    deliveryMode: cls.deliveryMode ?? "in_person",
    meetingUrl: cls.meetingUrl ?? null,
    location: cls.location ?? null,
    bookedCount: cls.bookedCount,
    waitlistCount: cls.waitlistCount,
  }));

  return (
    <ClassesFrame tab={view} onModeChange={dates.setMode}>
      <DatedClasses
        view={view}
        dates={dates}
        assignments={{
          trainers: trainers.data,
          trainersError: trainers.error,
          onAssignTrainer: async (cls, trainerId) => {
            try {
              // An empty id takes the trainer off; null would leave the class as it is.
              await updateClass(apiFetch, cls.id, cls.version, { trainerId: trainerId ?? "" });
            } catch (err) {
              return err instanceof ApiProblemError ? err.message : "The trainer was not saved.";
            }
            await classes.reload();
            return null;
          },
          onBookMember: async (cls, memberId) => {
            try {
              const booking = await bookClass(apiFetch, cls.id, memberId);
              await classes.reload();
              return { message: bookingAnswer(cls.name, booking.status, booking.waitlistPosition) };
            } catch (err) {
              return { error: err instanceof ApiProblemError ? err.message : "Booking failed." };
            }
          },
        }}
        loaded={classes.data ? displayItems : null}
        partial={classes.hasMore}
      >
        {(show) => (
          <ReadSection read={classes} label="classes" placeholder={<ScheduleSkeleton view={view} mode={dates.mode} />}>
            {() => (
              <>
                {show(displayItems)}
                <LoadMore read={classes} label="Load more classes" className="mt-3" />
              </>
            )}
          </ReadSection>
        )}
      </DatedClasses>
    </ClassesFrame>
  );
}
