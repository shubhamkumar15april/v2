"use client";

import React, { useEffect, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Button, Card, CardTitle, Notice, fieldClass } from "@/shared/ui";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { formatDateTime } from "@/shared/lib/format";
import { createShift, deleteShift, listShifts, listStaff, type Shift, type StaffUser } from "../api/desk";

const DAY = 86_400_000;

/** WF-43: the staff roster for the next two weeks. Management schedules; overlapping shifts are refused. */
export default function ShiftsScreen() {
  const demo = isDemoMode();
  const { authenticated, apiFetch, user } = useSession();
  const management = user?.role === "owner" || user?.role === "manager";
  const [items, setItems] = useState<Shift[]>([]);
  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [userId, setUserId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [now, setNow] = useState(0);

  // Bumped after every write so the effect below reads again.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void listShifts(apiFetch, new Date(Date.now() - DAY).toISOString(), new Date(Date.now() + 14 * DAY).toISOString())
      .then((page) => {
        if (!active) return;
        setItems(page.items);
        setNow(Date.now());
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load shifts.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, reload]);

  useEffect(() => {
    if (demo || !authenticated || !management) return;
    void listStaff(apiFetch)
      .then(setStaff)
      .catch(() => setStaff([]));
  }, [apiFetch, authenticated, demo, management]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setError(null);
    setFeedback(null);
    try {
      await action();
      setFeedback(done);
      setReload((n) => n + 1);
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
      <PageHeader title="Shifts" subtitle="Staff roster for the next two weeks" />
      <Notice tone="error">{error}</Notice>
      <Notice tone="success">{feedback}</Notice>
      <div className="grid gap-6 lg:grid-cols-3">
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
                      {s.displayName} ({s.role})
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
        <Card className={management ? "lg:col-span-2" : "lg:col-span-3"}>
          <CardTitle className="mb-3">Roster</CardTitle>
          {items.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">No shifts scheduled.</p>
          ) : (
            <ul className="divide-y divide-[var(--color-border)]">
              {items.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span>
                    <span className="font-medium">{s.userName}</span>{" "}
                    <span className="text-[var(--color-text-secondary)]">
                      {s.role} · {formatDateTime(s.startsAt)} – {formatDateTime(s.endsAt)}
                      {s.note ? ` · ${s.note}` : ""}
                    </span>
                  </span>
                  {management && Date.parse(s.endsAt) > now ? (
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
          )}
        </Card>
      </div>
    </div>
  );
}
