"use client";

import React, { useEffect, useState } from "react";
import { Button, Card, CardTitle, Notice } from "@/shared/ui";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDateTime } from "@/shared/lib/format";
import { checkOut, getOccupancy, type Occupancy } from "../../api/desk";

/** WF-26: who is in the gym now, with a desk check-out. Members who leave without checking out stay counted. */
export function OccupancyCard({ refreshKey }: { refreshKey: string }) {
  const { authenticated, apiFetch } = useSession();
  const [occupancy, setOccupancy] = useState<Occupancy | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Bumped after every write so the effect below reads again.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void getOccupancy(apiFetch)
      .then((value) => {
        if (active) setOccupancy(value);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load occupancy.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, refreshKey, reload]);

  const leave = async (attendanceId: string) => {
    setError(null);
    try {
      await checkOut(apiFetch, attendanceId);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Check-out was not saved.");
    }
  };

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <CardTitle>In the gym now</CardTitle>
        <span className="text-sm text-[var(--color-text-secondary)]">
          {occupancy ? `${occupancy.inside} inside · ${occupancy.checkedIn} checked in today` : "Loading…"}
        </span>
      </div>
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
