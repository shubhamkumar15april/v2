"use client";

import React, { useState } from "react";
import { Button, Card, CardTitle, Notice } from "@/shared/ui";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatTime } from "@/shared/lib/format";
import { checkOut, type Occupancy } from "../../api/desk";
import { Avatar } from "@/shared/ui/avatar";
import { SkeletonRows } from "@/shared/ui/skeleton";

/** WF-26: who is in the gym now, with a desk check-out. Members who leave without checking out stay counted. */
export function OccupancyCard({
  occupancy,
  timeZone,
  onChanged,
}: {
  /** Comes with the attendance log: undefined until it has loaded, null when the database cannot record check-outs yet. */
  occupancy: Occupancy | null | undefined;
  /** The gym's own time zone, for the check-in times. */
  timeZone?: string;
  onChanged: () => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const [error, setError] = useState<string | null>(null);

  const leave = async (attendanceId: string) => {
    setError(null);
    try {
      await checkOut(apiFetch, attendanceId);
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Check-out was not saved.");
    }
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <CardTitle>In the gym now</CardTitle>
        <span className="text-sm text-[var(--color-text-secondary)]">
          {occupancy
            ? `${occupancy.inside} inside · ${occupancy.checkedIn} checked in today`
            : occupancy === null
              ? "Not available yet"
              : ""}
        </span>
      </div>
      {occupancy === null ? (
        <p className="text-sm text-[var(--color-text-secondary)]">
          Check-out needs the latest database update first. Check-in and the activity log work as usual.
        </p>
      ) : null}
      <Notice tone="error">{error}</Notice>
      {occupancy === undefined ? <SkeletonRows label="who is in the gym" rows={2} avatar /> : null}
      {occupancy && occupancy.present.length > 0 ? (
        <ul className="grid gap-x-8 text-sm @3xl:grid-cols-2 @6xl:grid-cols-3">
          {occupancy.present.map((p) => (
            <li key={p.attendanceId} className="flex items-center gap-3 border-t border-[var(--color-border)] py-2">
              <Avatar name={p.memberName} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{p.memberName}</span>
                <span className="block text-xs text-[var(--color-text-secondary)] tabular-nums">
                  {p.memberCode} · in {formatTime(p.checkedInAt, timeZone)}
                </span>
              </span>
              <Button size="sm" variant="secondary" onClick={() => void leave(p.attendanceId)}>
                Check out
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
