"use client";

import React, { useEffect, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Button, Card, CardTitle, Notice, StatusBadge, fieldClass, type ForgeStatusTone } from "@/shared/ui";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { formatDateTime } from "@/shared/lib/format";
import { MemberCombobox } from "@/modules/members";
import { createComplaint, listComplaints, updateComplaint, type Complaint } from "../api/desk";

const CATEGORIES = ["facility", "equipment", "staff", "class", "billing", "other"] as const;
const PRIORITIES = ["low", "normal", "high"] as const;
const TONES: Record<string, ForgeStatusTone> = {
  open: "warning",
  in_progress: "scheduled",
  resolved: "active",
  closed: "neutral",
};
const label = (value: string) => value.replace("_", " ");

/** WF-48: log, work and close member complaints. Closing is management only. */
export default function ComplaintsScreen() {
  const demo = isDemoMode();
  const { authenticated, apiFetch, user } = useSession();
  const management = user?.role === "owner" || user?.role === "manager";
  const [status, setStatus] = useState("");
  const [items, setItems] = useState<Complaint[]>([]);
  const [memberId, setMemberId] = useState("");
  const [category, setCategory] = useState<string>("facility");
  const [priority, setPriority] = useState<string>("normal");
  const [subject, setSubject] = useState("");
  const [details, setDetails] = useState("");
  const [resolution, setResolution] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Bumped after every write so the effect below reads again.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void listComplaints(apiFetch, status || undefined)
      .then((value) => {
        if (active) setItems(value);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load complaints.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, status, reload]);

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
        <PageHeader title="Complaints" subtitle="Member complaints and their resolution" />
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Complaint tracking runs in server mode.</p>
        </Card>
      </div>
    );
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await createComplaint(apiFetch, { memberId: memberId || null, category, priority, subject, details });
      setSubject("");
      setDetails("");
      setMemberId("");
    }, "Complaint logged.");
  };

  const move = (complaint: Complaint, next: string) =>
    run(
      () =>
        updateComplaint(apiFetch, complaint, {
          status: next,
          ...(next === "resolved" || next === "closed"
            ? { resolution: resolution[complaint.id]?.trim() || complaint.resolution }
            : {}),
        }),
      `Complaint ${label(next)}.`,
    );

  return (
    <div className="space-y-6">
      <PageHeader title="Complaints" subtitle="Member complaints and their resolution" />
      <Notice tone="error">{error}</Notice>
      <Notice tone="success">{feedback}</Notice>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle className="mb-3">Log a complaint</CardTitle>
          <form onSubmit={submit} className="space-y-3">
            <MemberCombobox id="cmp-member" label="Member (optional)" value={memberId} onChange={setMemberId} />
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-medium">
                Category
                <select className={fieldClass} value={category} onChange={(e) => setCategory(e.target.value)}>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-medium">
                Priority
                <select className={fieldClass} value={priority} onChange={(e) => setPriority(e.target.value)}>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block text-xs font-medium">
              Subject
              <input
                className={fieldClass}
                required
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
            <label className="block text-xs font-medium">
              Details
              <textarea
                className={fieldClass}
                required
                maxLength={2000}
                rows={4}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
              />
            </label>
            <Button type="submit">Log complaint</Button>
          </form>
        </Card>
        <Card className="lg:col-span-2">
          <div className="mb-3 flex items-center justify-between gap-3">
            <CardTitle>Complaints</CardTitle>
            <select
              aria-label="Filter by status"
              className="min-h-11 rounded-md border border-[var(--color-border)] bg-transparent px-3 text-sm"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All</option>
              {Object.keys(TONES).map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </select>
          </div>
          {items.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">No complaints.</p>
          ) : (
            <ul className="divide-y divide-[var(--color-border)]">
              {items.map((c) => (
                <li key={c.id} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={TONES[c.status] ?? "neutral"} label={label(c.status)} />
                    <span className="font-medium">{c.subject}</span>
                    <span className="text-xs text-[var(--color-text-secondary)]">
                      {c.category} · {c.priority} ·{" "}
                      {c.memberName ? `${c.memberName}${c.memberCode ? ` (${c.memberCode})` : ""}` : "No member"} ·{" "}
                      {formatDateTime(c.createdAt)}
                    </span>
                  </div>
                  <p className="text-sm whitespace-pre-wrap">{c.details}</p>
                  {c.resolution ? <p className="text-sm">Resolution: {c.resolution}</p> : null}
                  {c.status !== "closed" ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {c.status === "open" ? (
                        <Button size="sm" variant="secondary" onClick={() => void move(c, "in_progress")}>
                          Start
                        </Button>
                      ) : null}
                      {c.status !== "resolved" ? (
                        <>
                          <input
                            aria-label={`Resolution for ${c.subject}`}
                            placeholder="Resolution"
                            className="min-h-11 flex-1 rounded-md border border-[var(--color-border)] bg-transparent px-3 text-sm"
                            value={resolution[c.id] ?? ""}
                            onChange={(e) => setResolution((r) => ({ ...r, [c.id]: e.target.value }))}
                          />
                          <Button size="sm" onClick={() => void move(c, "resolved")}>
                            Resolve
                          </Button>
                        </>
                      ) : (
                        <Button size="sm" variant="secondary" onClick={() => void move(c, "in_progress")}>
                          Reopen
                        </Button>
                      )}
                      {management ? (
                        <Button size="sm" variant="ghost" onClick={() => void move(c, "closed")}>
                          Close
                        </Button>
                      ) : null}
                    </div>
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
