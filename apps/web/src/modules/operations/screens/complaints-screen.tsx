"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Button, Card, CardTitle, FormSheet, Notice, StatusBadge, fieldClass, type ForgeStatusTone } from "@/shared/ui";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { useApiPages } from "@/shared/api/use-api-read";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDateTime, formatStatus } from "@/shared/lib/format";
import { MemberCombobox } from "@/modules/members";
import { createComplaint, listComplaints, updateComplaint, type Complaint } from "../api/desk";
import { DemoData } from "@/shared/auth/demo-data";
import { MessageSquareWarning, Plus } from "lucide-react";
import { FilterBar, FilterSelect } from "@/shared/ui/filter-bar";
import { NoMatches } from "@/shared/ui/empty-state";
import { Toast } from "@/shared/ui/toast";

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
function ComplaintsView() {
  const { apiFetch } = useSession();
  const management = useCan()("complaints.close");
  const [status, setStatus] = useState("");
  const complaints = useApiPages(
    `complaints/${status}`,
    (api, cursor) => listComplaints(api, { status, cursor }),
    "Failed to load complaints.",
  );
  const [memberId, setMemberId] = useState("");
  const [category, setCategory] = useState<string>("facility");
  const [priority, setPriority] = useState<string>("normal");
  const [subject, setSubject] = useState("");
  const [details, setDetails] = useState("");
  const [resolution, setResolution] = useState<Record<string, string>>({});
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
      await complaints.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "The change was not saved.");
    }
  };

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
      <PageHeader
        title="Complaints"
        subtitle="Member complaints and their resolution"
        actions={
          <Button
            type="button"
            onClick={() => {
              setError(null);
              setAdding(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Log a complaint
          </Button>
        }
      />
      <Notice tone="error">{adding ? null : error}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>
      <Card className="space-y-4">
        <CardTitle className="sr-only">Complaints</CardTitle>
        <FilterBar active={status !== ""} onClear={() => setStatus("")}>
          <FilterSelect label="Status" name="Filter by status" value={status} onChange={setStatus}>
            <option value="">All complaints</option>
            {Object.keys(TONES).map((s) => (
              <option key={s} value={s}>
                {formatStatus(s)}
              </option>
            ))}
          </FilterSelect>
        </FilterBar>
        <ReadSection read={complaints} label="complaints" rows={4}>
          {({ items }) =>
            items.length === 0 ? (
              <NoMatches
                what="complaints"
                active={status !== ""}
                onClear={() => setStatus("")}
                icon={MessageSquareWarning}
              />
            ) : (
              <ul className="divide-y divide-[var(--color-border)]">
                {items.map((c) => (
                  <li
                    key={c.id}
                    className="grid gap-x-8 gap-y-3 py-4 first:pt-0 last:pb-0 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] @5xl:items-center"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge tone={TONES[c.status] ?? "neutral"} label={formatStatus(c.status)} />
                        <span className="font-medium">{c.subject}</span>
                        <span className="text-xs text-[var(--color-text-secondary)]">
                          {formatStatus(c.category)} · {formatStatus(c.priority)} priority ·{" "}
                          {c.memberName ? `${c.memberName}${c.memberCode ? ` (${c.memberCode})` : ""}` : "No member"} ·{" "}
                          {formatDateTime(c.createdAt)}
                        </span>
                      </div>
                      <p className="text-sm whitespace-pre-wrap">{c.details}</p>
                      {c.resolution ? (
                        <p className="text-sm text-[var(--color-text-secondary)]">Resolution: {c.resolution}</p>
                      ) : null}
                    </div>
                    {c.status !== "closed" ? (
                      <div className="flex flex-wrap items-center gap-2 @5xl:justify-end">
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
                              className="field field-sm min-w-40 flex-1"
                              value={resolution[c.id] ?? ""}
                              onChange={(e) => setResolution((r) => ({ ...r, [c.id]: e.target.value }))}
                            />
                            <Button size="sm" variant="secondary" onClick={() => void move(c, "resolved")}>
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
            )
          }
        </ReadSection>
        <LoadMore read={complaints} label="Load more complaints" count={complaints.items.length} />
      </Card>
      <FormSheet open={adding} onOpenChange={setAdding} title="Log a complaint" error={error}>
        <form onSubmit={submit} className="space-y-3">
          <MemberCombobox id="cmp-member" label="Member (optional)" value={memberId} onChange={setMemberId} />
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-medium">
              Category
              <select className={fieldClass} value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {formatStatus(c)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium">
              Priority
              <select className={fieldClass} value={priority} onChange={(e) => setPriority(e.target.value)}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {formatStatus(p)}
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
          <Button type="submit" className="w-full">
            Log complaint
          </Button>
        </form>
      </FormSheet>
    </div>
  );
}

export default function ComplaintsScreen() {
  return (
    <DemoData>
      <ComplaintsView />
    </DemoData>
  );
}
