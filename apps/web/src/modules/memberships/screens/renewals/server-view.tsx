"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { getInitials } from "./shared";

interface RenewalCandidate {
  membershipId: string;
  memberId: string;
  memberCode: string;
  memberName: string;
  startDate: string;
  endDate: string;
  status: string;
  openFollowUp: {
    id: string;
    outcome: string;
    note: string;
    followUpOn: string | null;
  } | null;
}


export function ServerRenewalsView() {
  const { authenticated, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const renView = getSectionView("renewals");
  const [items, setItems] = useState<RenewalCandidate[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [manualWindowDays, setManualWindowDays] = useState<number | null>(null);
  const windowDays = manualWindowDays ?? (Number(renView.defaultFilter) || 14);
  const [selectedMsId, setSelectedMsId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState("contacted");
  const [note, setNote] = useState("");
  const [followUpOn, setFollowUpOn] = useState("");
  const [closePreviousOpen, setClosePreviousOpen] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = useCallback(async () => {
    if (!authenticated) return;
    const qs = new URLSearchParams({
      window: String(windowDays),
      limit: String(renView.pageSize),
    });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    try {
      const { data } = await apiFetch<{ items: RenewalCandidate[]; nextCursor?: string | null }>(
        `/api/v1/renewals?${qs.toString()}`,
      );
      setItems(data.items);
      setNextCursor(data.nextCursor ?? null);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load renewals.");
    }
  }, [apiFetch, authenticated, debouncedSearch, renView.pageSize, windowDays]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || !authenticated) return;
    setLoadingMore(true);
    try {
      const qs = new URLSearchParams({
        window: String(windowDays),
        limit: String(renView.pageSize),
        cursor: nextCursor,
      });
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: RenewalCandidate[]; nextCursor?: string | null }>(
        `/api/v1/renewals?${qs.toString()}`,
      );
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more renewals.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const qs = new URLSearchParams({
      window: String(windowDays),
      limit: String(renView.pageSize),
    });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    void apiFetch<{ items: RenewalCandidate[]; nextCursor?: string | null }>(`/api/v1/renewals?${qs.toString()}`)
      .then(({ data }) => {
        if (active) {
          setItems(data.items);
          setNextCursor(data.nextCursor ?? null);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load renewals.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, renView.pageSize, windowDays]);

  const handleLogFollowUp = async (e: React.FormEvent, membershipId: string) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/memberships/${membershipId}/follow-ups`, {
        method: "POST",
        body: {
          outcome,
          note: note.trim(),
          followUpOn: followUpOn.trim() || null,
          closePreviousOpen,
        },
      });
      setNote("");
      setFollowUpOn("");
      setSelectedMsId(null);
      setFeedback("Renewal follow-up recorded.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to record follow-up.");
    }
  };

  const handleCloseFollowUp = async (membershipId: string, followUpId: string) => {
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/memberships/${membershipId}/follow-ups/${followUpId}/close`, { method: "POST" });
      setFeedback("Open follow-up closed.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to close follow-up.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Renewals"
        subtitle="A daily follow-up queue for expired and expiring memberships."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Search renewals by member"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search member name or code…"
              className="min-h-11 w-52 rounded-lg border border-[var(--color-border)] px-3 text-sm"
            />
            <ViewCustomizer
              sectionKey="renewals"
              title="Renewals"
              columns={[
                { id: "memberCode", label: "Member code" },
                { id: "expiry", label: "Expiry date" },
              ]}
            />
            <label className="flex items-center gap-2 text-xs font-medium text-[var(--color-text-secondary)]">
              <span>Window</span>
              <select
                value={windowDays}
                onChange={(e) => setManualWindowDays(Number(e.target.value))}
                className="min-h-11 rounded-lg border border-[var(--color-border)] px-3 py-1.5 text-sm text-[var(--color-text-primary)]"
              >
                <option value={7}>+/- 7 days</option>
                <option value={14}>+/- 14 days</option>
                <option value={30}>+/- 30 days</option>
              </select>
            </label>
          </div>
        }
      />

      {error ? (
        <p role="alert" className="rounded-xl border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="rounded-xl border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">
          {feedback}
        </p>
      ) : null}

      {items.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No renewals currently due in this window.</p>
        </Card>
      ) : (
        <Card className="p-0">
          <div tabIndex={0} role="region" aria-label="Renewals due table" className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                  <th className="px-5 py-3 font-medium">Member</th>
                  {!renView.hiddenColumns.includes("expiry") ? (
                    <th className="px-4 py-3 font-medium">Expiry</th>
                  ) : null}
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Last follow-up</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {items.map((r) => {
                  const cellPad = renView.density === "compact" ? "py-2" : "py-3.5";
                  return (
                  <React.Fragment key={r.membershipId}>
                    <tr className="hover:bg-[var(--color-bg-subtle)]/40">
                      <td className={cn("px-5", cellPad)}>
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent-soft)] text-xs font-bold text-[var(--color-accent-text)]">
                            {getInitials(r.memberName)}
                          </span>
                          <div>
                            <Link href={`/members/${r.memberId}`} className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline">
                              {r.memberName}
                            </Link>
                            {!renView.hiddenColumns.includes("memberCode") ? (
                              <p className="font-mono text-xs text-[var(--color-text-secondary)]">{r.memberCode}</p>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      {!renView.hiddenColumns.includes("expiry") ? (
                        <td className={cn("tabular-nums px-4 text-xs text-[var(--color-text-primary)]", cellPad)}>
                          {r.endDate}
                        </td>
                      ) : null}
                      <td className={cn("px-4", cellPad)}>
                        <StatusBadge tone={r.status === "active" ? "active" : "warning"} label={r.status} />
                      </td>
                      <td className={cn("px-4 text-xs text-[var(--color-text-secondary)]", cellPad)}>
                        {r.openFollowUp ? (
                          <span className="capitalize text-[var(--color-text-primary)]">
                            {r.openFollowUp.outcome.replaceAll("_", " ")}
                            {r.openFollowUp.followUpOn ? ` · ${r.openFollowUp.followUpOn}` : ""}
                          </span>
                        ) : (
                          "Not contacted"
                        )}
                      </td>
                      <td className={cn("px-5 text-right", cellPad)}>
                        <div className="inline-flex flex-wrap justify-end gap-2">
                          {r.openFollowUp ? (
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => void handleCloseFollowUp(r.membershipId, r.openFollowUp!.id)}
                            >
                              Close follow-up
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => {
                              setSelectedMsId((prev) => {
                                const next = prev === r.membershipId ? null : r.membershipId;
                                if (next !== prev) {
                                  setOutcome("contacted");
                                  setNote("");
                                  setFollowUpOn("");
                                  setClosePreviousOpen(true);
                                }
                                return next;
                              });
                            }}
                          >
                            {selectedMsId === r.membershipId ? "Hide form" : "Log follow-up"}
                          </Button>
                          <Button asChild>
                            <Link href={`/members/${r.memberId}`}>Renew</Link>
                          </Button>
                        </div>
                      </td>
                    </tr>
                    {selectedMsId === r.membershipId ? (
                      <tr>
                        <td
                          colSpan={renView.hiddenColumns.includes("expiry") ? 4 : 5}
                          className="bg-[var(--color-bg-subtle)]/60 px-5 py-4"
                        >
                          <form onSubmit={(e) => void handleLogFollowUp(e, r.membershipId)} className="grid gap-3 sm:grid-cols-4">
                            <div>
                              <label htmlFor={`fu-outcome-${r.membershipId}`} className="mb-1 block text-xs font-medium">
                                Outcome
                              </label>
                              <select
                                id={`fu-outcome-${r.membershipId}`}
                                value={outcome}
                                onChange={(e) => setOutcome(e.target.value)}
                                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm"
                              >
                                <option value="contacted">Contacted</option>
                                <option value="will_renew">Will renew</option>
                                <option value="declined">Declined</option>
                                <option value="no_response">No response</option>
                              </select>
                            </div>
                            <div>
                              <label htmlFor={`fu-date-${r.membershipId}`} className="mb-1 block text-xs font-medium">
                                Follow-up date
                              </label>
                              <input
                                id={`fu-date-${r.membershipId}`}
                                type="date"
                                value={followUpOn}
                                onChange={(e) => setFollowUpOn(e.target.value)}
                                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <label htmlFor={`fu-note-${r.membershipId}`} className="mb-1 block text-xs font-medium">
                                Note
                              </label>
                              <input
                                id={`fu-note-${r.membershipId}`}
                                value={note}
                                onChange={(e) => setNote(e.target.value)}
                                placeholder="Call outcome or renewal plan"
                                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm"
                              />
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-4">
                              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs">
                                <input
                                  type="checkbox"
                                  checked={closePreviousOpen}
                                  onChange={(e) => setClosePreviousOpen(e.target.checked)}
                                  className="h-4 w-4"
                                />
                                <span>Close previous open follow-up automatically</span>
                              </label>
                              <Button type="submit">Save follow-up</Button>
                            </div>
                          </form>
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {nextCursor ? (
            <div className="flex justify-center border-t border-[var(--color-border)] p-4">
              <Button type="button" variant="secondary" size="sm" loading={loadingMore} onClick={() => void loadMore()}>
                Load more renewals
              </Button>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  );
}
