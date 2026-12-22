"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ExternalLink, MapPin, Users, Video } from "lucide-react";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { useCustomization } from "@/shared/customization/preferences";
import {
  getDeliveryBadgeTone,
  getDeliveryLabel,
  getJoinButtonLabel,
  normalizeDeliveryMode,
} from "../../lib/class-delivery";
import { formatDate, formatTime } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { cn } from "@/shared/lib/utils";

export interface ClassDisplayItem {
  id: string;
  name: string;
  trainerName: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  status: string;
  deliveryMode: string;
  meetingUrl: string | null;
  location: string | null;
  bookedCount: number;
  waitlistCount: number;
}

export function getMonday(baseIso: string): Date {
  const parts = baseIso.split("-").map(Number);
  const d = new Date(Date.UTC(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1));
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

export function addDays(d: Date, days: number): Date {
  const next = new Date(d.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export const WEEKDAY_NAMES = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

export function ClassesScheduleBoard({
  classes,
  todayIso,
  manualViewMode,
  onViewModeChange,
}: {
  classes: ClassDisplayItem[];
  todayIso: string;
  manualViewMode: "week" | "agenda" | null;
  onViewModeChange: (mode: "week" | "agenda") => void;
}) {
  const { prefs } = useCustomization();
  const clsView = prefs.views.classes;
  const viewMode: "week" | "agenda" = manualViewMode ?? (clsView.defaultFilter === "agenda" ? "agenda" : "week");
  const [weekOffset, setWeekOffset] = useState(0);
  const timeZone = useBranchTimeZone();
  /** The calendar day a class starts on in the branch time zone (not in UTC). */
  const localDay = (instant: string) =>
    new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(
      new Date(instant),
    );

  const weekStart = useMemo(() => addDays(getMonday(todayIso), weekOffset * 7), [todayIso, weekOffset]);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const rangeLabel = `${formatDate(toIsoDate(weekStart))} – ${formatDate(toIsoDate(addDays(weekStart, 6)))}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-1 text-xs">
            <button
              type="button"
              aria-label="Previous week"
              onClick={() => setWeekOffset((w) => w - 1)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset(0)}
              className="px-3 py-1 font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] rounded-md"
            >
              This week
            </button>
            <button
              type="button"
              aria-label="Next week"
              onClick={() => setWeekOffset((w) => w + 1)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <span className="text-xs font-medium text-[var(--color-text-secondary)]">{rangeLabel}</span>
        </div>

        <div className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => onViewModeChange("week")}
            className={cn(
              "rounded-md px-3 py-1.5 transition-colors",
              viewMode === "week"
                ? "bg-[var(--color-bg-surface)] font-semibold text-[var(--color-text-primary)]"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
            )}
          >
            Week
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange("agenda")}
            className={cn(
              "rounded-md px-3 py-1.5 transition-colors",
              viewMode === "agenda"
                ? "bg-[var(--color-bg-surface)] font-semibold text-[var(--color-text-primary)]"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
            )}
          >
            Agenda
          </button>
        </div>
      </div>

      {viewMode === "week" ? (
        <div className="glass-panel grid grid-cols-1 divide-y divide-[var(--color-border)] overflow-hidden rounded-xl border border-[var(--color-border)] lg:grid-cols-7 lg:divide-x lg:divide-y-0">
          {weekDays.map((dayDate, idx) => {
            const iso = toIsoDate(dayDate);
            const isToday = iso === todayIso;
            const dayClasses = classes.filter((c) => localDay(c.startsAt) === iso);

            return (
              <div key={iso} className="flex min-h-[200px] flex-col">
                <div className="border-b border-[var(--color-border)] py-3 text-center">
                  <p className="text-[10px] font-semibold tracking-wider text-[var(--color-text-secondary)] uppercase">
                    {WEEKDAY_NAMES[idx]}
                  </p>
                  <div className="mt-1 flex justify-center">
                    <span
                      className={cn(
                        "font-display tabular-nums inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold",
                        isToday
                          ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]"
                          : "text-[var(--color-text-primary)]",
                      )}
                    >
                      {dayDate.getUTCDate()}
                    </span>
                  </div>
                </div>

                <div className="flex-1 space-y-2 p-2.5">
                  {dayClasses.map((cls) => (
                    <Link
                      key={cls.id}
                      href={`/classes/view?id=${cls.id}`}
                      className={cn(
                        "block rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-left transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-hover)]",
                        clsView.density === "compact" ? "p-1.5" : "p-2.5",
                      )}
                    >
                      <p className="tabular-nums text-[11px] text-[var(--color-text-secondary)]">
                        {formatTime(cls.startsAt, timeZone)}
                      </p>
                      <p className="mt-0.5 text-xs font-semibold text-[var(--color-text-primary)]">{cls.name}</p>
                      {!clsView.hiddenColumns.includes("trainer") ? (
                        <p className="text-[11px] text-[var(--color-text-secondary)]">{cls.trainerName}</p>
                      ) : null}
                      {!clsView.hiddenColumns.includes("delivery") ||
                      (!clsView.hiddenColumns.includes("location") && cls.location) ? (
                        <p className="mt-1 flex items-center gap-1 text-[11px] text-[var(--color-text-secondary)]">
                          {normalizeDeliveryMode(cls.deliveryMode) === "in_person" ? (
                            <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                          ) : (
                            <Video className="h-3 w-3 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                          )}
                          <span className="truncate">
                            {!clsView.hiddenColumns.includes("delivery") ? getDeliveryLabel(cls.deliveryMode) : ""}
                            {!clsView.hiddenColumns.includes("delivery") &&
                            cls.location &&
                            !clsView.hiddenColumns.includes("location")
                              ? " · "
                              : ""}
                            {cls.location && !clsView.hiddenColumns.includes("location") ? cls.location : ""}
                          </span>
                        </p>
                      ) : null}
                      {!clsView.hiddenColumns.includes("capacity") ? (
                        <p className="tabular-nums mt-2 flex items-center gap-1 text-[11px] text-[var(--color-text-secondary)]">
                          <Users className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {cls.bookedCount}/{cls.capacity} booked
                          </span>
                        </p>
                      ) : null}
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {viewMode === "agenda" ? (
        <div className="grid gap-4 md:grid-cols-2">
          {classes.length === 0 ? (
            <Card>
              <p className="text-sm text-[var(--color-text-secondary)]">No classes scheduled yet.</p>
            </Card>
          ) : (
            classes.slice(0, clsView.pageSize).map((cls) => (
              <Card key={cls.id} className={clsView.density === "compact" ? "space-y-2 p-4" : "space-y-3"}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <Link
                      href={`/classes/view?id=${cls.id}`}
                      className="text-base font-semibold text-[var(--color-accent-text)] hover:underline"
                    >
                      {cls.name}
                    </Link>
                    {!clsView.hiddenColumns.includes("trainer") ||
                    (cls.location && !clsView.hiddenColumns.includes("location")) ? (
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        {!clsView.hiddenColumns.includes("trainer") ? `Trainer: ${cls.trainerName}` : ""}
                        {!clsView.hiddenColumns.includes("trainer") &&
                        cls.location &&
                        !clsView.hiddenColumns.includes("location")
                          ? " · "
                          : ""}
                        {cls.location && !clsView.hiddenColumns.includes("location") ? cls.location : ""}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!clsView.hiddenColumns.includes("delivery") ? (
                      <StatusBadge
                        tone={getDeliveryBadgeTone(cls.deliveryMode)}
                        label={getDeliveryLabel(cls.deliveryMode)}
                      />
                    ) : null}
                    <StatusBadge
                      tone={cls.status === "cancelled" ? "danger" : "scheduled"}
                      label={cls.status === "cancelled" ? "Cancelled" : "Scheduled"}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-text-secondary)]">
                  <span className="tabular-nums">
                    {formatDate(cls.startsAt, timeZone)} · {formatTime(cls.startsAt, timeZone)}–
                    {formatTime(cls.endsAt, timeZone)}
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    {!clsView.hiddenColumns.includes("capacity") ? (
                      <span className="tabular-nums font-medium text-[var(--color-text-primary)]">
                        Booked {cls.bookedCount}/{cls.capacity} · Waitlist {cls.waitlistCount}
                      </span>
                    ) : null}
                    {cls.status === "scheduled" && cls.meetingUrl ? (
                      <Button asChild size="sm" variant="secondary">
                        <a href={cls.meetingUrl} target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{getJoinButtonLabel(cls.deliveryMode)}</span>
                        </a>
                      </Button>
                    ) : null}
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
