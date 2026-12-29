"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { Button, Card, CardTitle, EmptyState, FormSheet, Notice, fieldClass } from "@/shared/ui";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { useApiPages, useApiRead } from "@/shared/api/use-api-read";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate, formatDateTime, formatStatus, formatTime } from "@/shared/lib/format";
import { Avatar } from "@/shared/ui/avatar";
import {
  activeStaff,
  createShift,
  deleteShift,
  listShifts,
  listStaff,
  shiftsWorkspaceUrl,
  type ShiftsWorkspace,
} from "../api/desk";
import { DemoData } from "@/shared/auth/demo-data";
import { Toast } from "@/shared/ui/toast";
import { CalendarClock, Plus } from "lucide-react";

const DAY = 86_400_000;

/** The roster as it is read: one group for each day, in the order the shifts came. */
function byDay<T extends { startsAt: string }>(shifts: readonly T[]): [string, T[]][] {
  const days = new Map<string, T[]>();
  for (const shift of shifts) {
    const day = formatDate(shift.startsAt);
    days.set(day, [...(days.get(day) ?? []), shift]);
  }
  return [...days];
}

/** WF-43: the staff roster for the next two weeks. Management schedules; overlapping shifts are refused. */
function ShiftsView() {
  const { apiFetch } = useSession();
  const management = useCan()("shifts.manage");
  // Fixed while the page is open: the next page of the roster must ask for the same period.
  const [{ now, from, to }] = useState(() => {
    const opened = Date.now();
    return { now: opened, from: new Date(opened - DAY).toISOString(), to: new Date(opened + 14 * DAY).toISOString() };
  });
  const screen = useScreenRead<ShiftsWorkspace>(shiftsWorkspaceUrl({ from, to }), "shifts");
  const shifts = useApiPages(
    "shifts",
    screen.pages("shifts", (api, cursor) => listShifts(api, { from, to, cursor }), { main: true }),
    "Failed to load shifts.",
  );
  const users = useApiRead(
    management ? "shifts/staff" : null,
    screen.feed("staff", listStaff),
    "Could not load staff names.",
  );
  const staff = users.data ? activeStaff(users.data) : [];
  const [userId, setUserId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [note, setNote] = useState("");
  const editMode = useEditMode();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setError(null);
    setFeedback(null);
    try {
      await action();
      setAdding(false);
      setFeedback(done);
      await shifts.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "The change was not saved.");
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(
      () =>
        createShift(apiFetch, {
          userId,
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
          note: note.trim() || null,
        }),
      "Shift added.",
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Shifts"
        subtitle="Staff roster for the next two weeks"
        actions={
          management ? (
            <>
              <EditModeSwitch mode={editMode} />
              <Button
                type="button"
                onClick={() => {
                  setError(null);
                  setAdding(true);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add shift
              </Button>
            </>
          ) : null
        }
      />
      <Notice tone="error">{adding ? null : error}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>
      <Card>
        <CardTitle className="mb-3">Roster</CardTitle>
        <ReadSection read={shifts} label="shifts" rows={4} avatars>
          {({ items }) =>
            items.length === 0 ? (
              <EmptyState icon={CalendarClock} title="No shifts scheduled." />
            ) : (
              <div className="grid items-start gap-x-8 gap-y-6 @3xl:grid-cols-2 @7xl:grid-cols-3">
                {byDay(items).map(([day, dayShifts]) => (
                  <section key={day} aria-label={day}>
                    <h3 className="border-b border-[var(--color-border)] pb-2 text-xs font-medium text-[var(--color-text-secondary)]">
                      {day}
                    </h3>
                    <ul className="divide-y divide-[var(--color-border)]">
                      {dayShifts.map((s) => (
                        <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                          <Avatar name={s.userName} />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium">{s.userName}</span>
                            <span className="block text-xs text-[var(--color-text-secondary)]">
                              {formatStatus(s.role)}
                              {s.note ? ` · ${s.note}` : ""}
                            </span>
                          </span>
                          <span className="tabular-nums">
                            {formatTime(s.startsAt)} –{" "}
                            {formatDate(s.endsAt) === day ? formatTime(s.endsAt) : formatDateTime(s.endsAt)}
                          </span>
                          {management && editMode.on && Date.parse(s.endsAt) > now ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => void run(() => deleteShift(apiFetch, s.id), "Shift removed.")}
                            >
                              Remove
                            </Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )
          }
        </ReadSection>
        <LoadMore read={shifts} label="Load more shifts" className="mt-3" />
      </Card>
      <FormSheet
        open={adding}
        onOpenChange={setAdding}
        title="Add shift"
        description="Overlapping shifts for one person are refused."
        error={error}
      >
        <form onSubmit={submit} className="space-y-3">
          <label className="block text-xs font-medium">
            Staff member
            <select className={fieldClass} required value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">Select…</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.displayName} ({formatStatus(s.role)})
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium">
            Starts
            <input
              className={fieldClass}
              type="datetime-local"
              required
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </label>
          <label className="block text-xs font-medium">
            Ends
            <input
              className={fieldClass}
              type="datetime-local"
              required
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
            />
          </label>
          <label className="block text-xs font-medium">
            Note
            <input className={fieldClass} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <Button type="submit" className="w-full">
            Add shift
          </Button>
        </form>
      </FormSheet>
    </div>
  );
}

export default function ShiftsScreen() {
  return (
    <DemoData>
      <ShiftsView />
    </DemoData>
  );
}
