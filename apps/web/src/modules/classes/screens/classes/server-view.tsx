"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { useSession } from "@/shared/auth/session-context";
import { getBranchOverview } from "@/shared/api/branch-overview";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { listTrainers, type Trainer } from "@/modules/catalog";
import { listClasses, type ClassSummary } from "../../api/classes";
import { ClassDisplayItem, ClassesScheduleBoard } from "./shared";

type ServerClassRow = ClassSummary;

export function ServerClassesView() {
  const { user, authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const clsView = prefs.views.classes;
  const isDesk = user?.role === "owner" || user?.role === "manager" || user?.role === "reception";
  const [classes, setClasses] = useState<ServerClassRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [trainers, setTrainers] = useState<Trainer[]>([]);
  const [todayIso, setTodayIso] = useState(() => new Date().toISOString().slice(0, 10));
  const [manualViewMode, setManualViewMode] = useState<"week" | "agenda" | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    Promise.all([
      listClasses(apiFetch, { limit: clsView.pageSize }),
      listTrainers(apiFetch).catch(() => [] as Trainer[]),
      getBranchOverview(apiFetch).catch(() => ({ gymDay: "" })),
    ])
      .then(([cls, tr, ov]) => {
        if (!active) return;
        setClasses(cls.items);
        setNextCursor(cls.nextCursor ?? null);
        setTrainers(tr);
        if (ov.gymDay) setTodayIso(ov.gymDay);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, clsView.pageSize]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || !authenticated) return;
    setLoadingMore(true);
    try {
      const data = await listClasses(apiFetch, { limit: clsView.pageSize, cursor: nextCursor });
      setClasses((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch {
      // ignore
    } finally {
      setLoadingMore(false);
    }
  };

  const displayItems: ClassDisplayItem[] = classes.map((cls) => ({
    id: cls.id,
    name: cls.name,
    trainerName: trainers.find((t) => t.id === cls.trainerId)?.name ?? "Unassigned",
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
        <>
          <ClassesScheduleBoard
            classes={displayItems}
            todayIso={todayIso}
            manualViewMode={manualViewMode}
            onViewModeChange={setManualViewMode}
          />
          {nextCursor ? (
            <div className="flex justify-center pt-2">
              <Button type="button" variant="secondary" size="sm" loading={loadingMore} onClick={() => void loadMore()}>
                Load more classes
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
