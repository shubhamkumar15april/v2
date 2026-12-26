"use client";

import React, { useState } from "react";
import { Button, Card, CardTitle, Notice } from "@/shared/ui";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDateTime } from "@/shared/lib/format";
import { checkOut, type Occupancy } from "../../api/desk";

/** WF-26: who is in the gym now, with a desk check-out. Members who leave without checking out stay counted. */
export function OccupancyCard({
  occupancy,
  onChanged,
}: {
  /** Comes with the attendance log: undefined until it has loaded, null when the database cannot record check-outs yet. */
  occupancy: Occupancy | null | undefined;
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
              : "Loading…"}
        </span>
      </div>
      {occupancy === null ? (
        <p className="text-sm text-[var(--color-text-secondary)]">
          Check-out needs the latest database update first. Check-in and the activity log work as usual.
        </p>
      ) : null}
      <Notice tone="error">{error}</Notice>
      {occupancy && occupancy.present.length > 0 ? (
        <ul className="divide-y divide-[var(--color-border)] text-sm">
          {occupancy.present.map((p) => (
            <li key={p.attendanceId} className="flex items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{p.memberName}</span>{" "}
                <span className="text-[var(--color-text-secondary)]">
                  {p.memberCode} · in {formatDateTime(p.checkedInAt)}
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
