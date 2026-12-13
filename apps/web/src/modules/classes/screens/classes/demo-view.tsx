"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { useDemoStore } from "@/demo/demo-store";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { ClassDisplayItem, ClassesScheduleBoard } from "./shared";

export function DemoClassesView() {
  const { state } = useDemoStore();
  const isDesk =
    state.activeRole === "owner" || state.activeRole === "manager" || state.activeRole === "reception";
  const [manualViewMode, setManualViewMode] = useState<"week" | "agenda" | null>(null);

  const displayItems: ClassDisplayItem[] = state.classes.map((cls) => ({
    id: cls.id,
    name: cls.name,
    trainerName: state.trainers.find((t) => t.id === cls.trainerId)?.name ?? "Unassigned",
    startsAt: cls.startsAt,
    endsAt: cls.endsAt,
    capacity: cls.capacity,
    status: cls.status,
    deliveryMode: cls.deliveryMode ?? "in_person",
    meetingUrl: cls.meetingUrl ?? null,
    location: cls.location ?? null,
    bookedCount: state.bookings.filter((b) => b.classId === cls.id && b.status === "booked").length,
    waitlistCount: state.bookings.filter((b) => b.classId === cls.id && b.status === "waitlisted").length,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Classes"
        subtitle="Plan your week and manage session bookings."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ViewCustomizer
              sectionKey="classes"
              title="Classes"
              columns={[
                { id: "trainer", label: "Trainer" },
                { id: "delivery", label: "Delivery mode" },
                { id: "location", label: "Studio location" },
                { id: "capacity", label: "Booked / capacity" },
              ]}
              filterOptions={[
                { value: "week", label: "Week calendar view" },
                { value: "agenda", label: "Agenda cards view" },
              ]}
              onApplyFilter={(f) => setManualViewMode(f === "agenda" ? "agenda" : "week")}
            />
            {isDesk ? (
              <Button asChild>
                <Link href="/classes/new">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Schedule class</span>
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />

      {displayItems.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No classes scheduled yet.</p>
        </Card>
      ) : (
        <ClassesScheduleBoard
          classes={displayItems}
          todayIso={state.todayGymDay}
          manualViewMode={manualViewMode}
          onViewModeChange={setManualViewMode}
        />
      )}
    </div>
  );
}
