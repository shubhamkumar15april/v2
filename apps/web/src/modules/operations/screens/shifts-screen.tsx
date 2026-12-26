"use client";

import React, { useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { Button, Card, CardTitle, Notice, fieldClass } from "@/shared/ui";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { useApiPages, useApiRead } from "@/shared/api/use-api-read";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { formatDateTime, formatStatus } from "@/shared/lib/format";
import {
  activeStaff,
  createShift,
  deleteShift,
  listShifts,
  listStaff,
  shiftsWorkspaceUrl,
  type ShiftsWorkspace,
} from "../api/desk";

const DAY = 86_400_000;

/** WF-43: the staff roster for the next two weeks. Management schedules; overlapping shifts are refused. */
export default function ShiftsScreen() {
  const demo = isDemoMode();
  const { apiFetch, user } = useSession();
  const management = user?.role === "owner" || user?.role === "manager";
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
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setError(null);
    setFeedback(null);
    try {
      await action();
      setFeedback(done);
      await shifts.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "The change was not saved.");
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Shifts" subtitle="Staff roster" />
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Shift scheduling runs in server mode.</p>
        </Card>
      </div>
    );
  }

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
        actions={management ? <EditModeSwitch mode={editMode} /> : null}
      />
      <Notice tone="error">{error}</Notice>
      <Notice tone="success">{feedback}</Notice>
      <div className="grid gap-6 @3xl:grid-cols-3">
        {management ? (
          <Card>
            <CardTitle className="mb-3">Add a shift</CardTitle>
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
              <Button type="submit">Add shift</Button>
            </form>
          </Card>
        ) : null}
        <Card className={management ? "@3xl:col-span-2" : "@3xl:col-span-3"}>
          <CardTitle className="mb-3">Roster</CardTitle>
          <ReadSection read={shifts} label="shifts">
            {({ items }) =>
              items.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No shifts scheduled.</p>
              ) : (
                <ul className="divide-y divide-[var(--color-border)]">
                  {items.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                      <span>
                        <span className="font-medium">{s.userName}</span>{" "}
                        <span className="text-[var(--color-text-secondary)]">
                          {formatStatus(s.role)} · {formatDateTime(s.startsAt)} – {formatDateTime(s.endsAt)}
                          {s.note ? ` · ${s.note}` : ""}
                        </span>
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
              )
            }
          </ReadSection>
          <LoadMore read={shifts} label="Load more shifts" className="mt-3" />
        </Card>
      </div>
    </div>
  );
}
