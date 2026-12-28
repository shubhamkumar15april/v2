"use client";

import React, { useEffect, useState } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { Avatar } from "@/shared/ui/avatar";
import { cn } from "@/shared/lib/utils";

export type SeatStatus = "booked" | "attended" | "no_show";

export interface SeatRow {
  id: string;
  name: string;
  status: SeatStatus;
}

/** Bookings that hold a seat; the rest are the waitlist, skipped or cancelled. */
export const isSeat = (status: string): status is SeatStatus => ["booked", "attended", "no_show"].includes(status);

const MARKS = [
  { status: "attended", label: "Came" },
  { status: "no_show", label: "No-show" },
] as const;

/** The class's seats. Before it starts the desk can cancel a booking; from then on it marks who came (WF-35). */
export function BookedCard({
  seats,
  startsAt,
  canEdit,
  onCancel,
  onMark,
}: {
  seats: SeatRow[];
  startsAt: string;
  canEdit: boolean;
  onCancel: (bookingId: string) => void | Promise<void>;
  onMark: (marks: { bookingId: string; status: SeatStatus }[]) => void | Promise<void>;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  // The page may be open when the class starts.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const started = new Date(startsAt).getTime() <= now;
  const unmarked = seats.filter((s) => s.status === "booked");
  const came = seats.filter((s) => s.status === "attended").length;

  const act = async (action: () => void | Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Booked ({seats.length})</CardTitle>
        {canEdit && started && unmarked.length > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => void act(() => onMark(unmarked.map((s) => ({ bookingId: s.id, status: "attended" }))))}
          >
            {unmarked.length === seats.length ? "Everyone came" : "The rest came"}
          </Button>
        ) : null}
      </div>
      {started && seats.length > 0 ? (
        <p className="mt-1 text-xs text-[var(--color-text-secondary)] tabular-nums">
          {came} came · {seats.length - came - unmarked.length} no-show · {unmarked.length} not marked
        </p>
      ) : null}
      {seats.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--color-text-secondary)]">Nobody is booked yet.</p>
      ) : null}
      <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
        {seats.map((seat) => (
          <li
            key={seat.id}
            className={cn("flex items-center justify-between gap-2 py-2.5", canEdit && started && "flex-wrap")}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Avatar name={seat.name} className="h-8 w-8" />
              <span className="min-w-0 break-words">{seat.name}</span>
            </span>
            {canEdit && started ? (
              <span className="flex gap-1.5" role="group" aria-label={`Attendance of ${seat.name}`}>
                {MARKS.map((mark) => {
                  const on = seat.status === mark.status;
                  return (
                    <Button
                      key={mark.status}
                      type="button"
                      size="sm"
                      variant={on ? "primary" : "secondary"}
                      aria-pressed={on}
                      disabled={busy}
                      // Pressing the current mark again takes it back.
                      onClick={() =>
                        void act(() => onMark([{ bookingId: seat.id, status: on ? "booked" : mark.status }]))
                      }
                    >
                      {mark.label}
                    </Button>
                  );
                })}
              </span>
            ) : canEdit ? (
              <Button
                type="button"
                size="sm"
                variant="dangerOutline"
                disabled={busy}
                onClick={() => void act(() => onCancel(seat.id))}
              >
                Cancel
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
