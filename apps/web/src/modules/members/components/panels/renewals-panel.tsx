"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { RefreshCw, Search } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { diffDaysIso, formatMoneyMinor } from "@/shared/lib/format";
import type { ServerPlan } from "./types";

/* -------------------------------------------------------------------------- */
/* 3. MONITOR RENEWALS                                                        */
/* -------------------------------------------------------------------------- */

interface RenewalRow {
  membershipId: string;
  memberId: string;
  memberCode: string;
  memberName: string;
  startDate: string;
  endDate: string;
  status: string;
  openFollowUp: { id: string; outcome: string; note: string; followUpOn: string | null } | null;
}

export function MemberRenewalsPanel({
  onOpenEnrollForMember,
  onOpenAccount,
}: {
  onOpenEnrollForMember: (memberId: string) => void;
  onOpenAccount: (memberId: string) => void;
}) {
  const demo = isDemoMode();
  const { authenticated, branchId, apiFetch } = useSession();
  const { state: demoState, renewMembership } = useDemoStore();

  const [windowDays, setWindowDays] = useState(14);
  const [query, setQuery] = useState("");
  const [serverRows, setServerRows] = useState<RenewalRow[]>([]);
  const [plans, setPlans] = useState<ServerPlan[]>([]);
  const [selectedPlanVersionId, setSelectedPlanVersionId] = useState("");
  const [followUpMembershipId, setFollowUpMembershipId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState("contacted");
  const [note, setNote] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const qs = new URLSearchParams({ window: String(windowDays), limit: "25" });
    if (query.trim()) qs.set("q", query.trim());
    void Promise.all([
      apiFetch<{ items: RenewalRow[] }>(`/api/v1/renewals?${qs.toString()}`),
      apiFetch<{ items: ServerPlan[] }>("/api/v1/plans"),
    ])
      .then(([ren, pl]) => {
        if (!active) return;
        setServerRows(ren.data.items);
        const activePlans = pl.data.items.filter((p) => p.active && p.versions.length > 0);
        setPlans(activePlans);
        const firstVer = activePlans[0]?.versions.at(-1);
        if (firstVer) setSelectedPlanVersionId((prev) => prev || firstVer.id);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load renewals.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, query, reloadTick, windowDays]);

  const demoRows = useMemo<RenewalRow[]>(() => {
    if (!demo) return [];
    const term = query.trim().toLowerCase();
    return demoState.memberships
      .filter((ms) => {
        if (ms.status === "cancelled" || ms.status === "scheduled") return false;
        const hasSuccessor = demoState.memberships.some((other) => other.previousMembershipId === ms.id);
        if (hasSuccessor) return false;
        const delta = diffDaysIso(ms.endDate, demoState.todayGymDay);
        return Math.abs(delta) <= windowDays;
      })
      .map((ms) => {
        const m = demoState.members.find((mem) => mem.id === ms.memberId);
        return {
          membershipId: ms.id,
          memberId: ms.memberId,
          memberCode: m?.memberCode ?? "",
          memberName: m ? `${m.firstName} ${m.lastName}`.trim() : ms.memberId,
          startDate: ms.startDate,
          endDate: ms.endDate,
          status: ms.status,
          openFollowUp: null,
        };
      })
      .filter((r) => !term || r.memberName.toLowerCase().includes(term) || r.memberCode.toLowerCase().includes(term));
  }, [demo, demoState.members, demoState.memberships, demoState.todayGymDay, query, windowDays]);

  const rows = demo ? demoRows : serverRows;
  const activePlans = demo ? demoState.plans.filter((p) => p.active) : plans;
  const effectivePlanVer = demo
    ? selectedPlanVersionId || activePlans[0]?.versions.at(-1)?.id || ""
    : selectedPlanVersionId;

  const quickRenew = async (row: RenewalRow) => {
    if (!effectivePlanVer) {
      onOpenEnrollForMember(row.memberId);
      return;
    }
    setError(null);
    setFeedback(null);
    if (demo) {
      const res = renewMembership({ membershipId: row.membershipId, planVersionId: effectivePlanVer });
      if (!res.ok || !res.data) {
        setError(res.error ?? "Renewal failed.");
        return;
      }
      setFeedback(`Renewed ${row.memberName} (${res.data.invoice.number}). Opening receipt collection…`);
      onOpenEnrollForMember(row.memberId);
      return;
    }
    setBusyId(row.membershipId);
    try {
      const { data } = await apiFetch<{ invoice: { number: string } }>(
        `/api/v1/memberships/${encodeURIComponent(row.membershipId)}/renew`,
        {
          method: "POST",
          idempotencyKey: crypto.randomUUID(),
          body: { planVersionId: effectivePlanVer, startDate: null },
        },
      );
      setFeedback(`Renewed ${row.memberName} (${data.invoice.number}). Opening receipt collection…`);
      onOpenEnrollForMember(row.memberId);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Renewal failed.");
    } finally {
      setBusyId(null);
    }
  };

  const logFollowUp = async (e: React.FormEvent, membershipId: string) => {
    e.preventDefault();
    if (demo) {
      setFeedback("Follow-up logged locally in Demo Mode.");
      setFollowUpMembershipId(null);
      return;
    }
    setBusyId(membershipId);
    try {
      await apiFetch(`/api/v1/memberships/${encodeURIComponent(membershipId)}/follow-ups`, {
        method: "POST",
        body: { outcome, note: note.trim(), followUpOn: null, closePreviousOpen: true },
      });
      setNote("");
      setFollowUpMembershipId(null);
      setFeedback("Renewal follow-up recorded.");
      setReloadTick((t) => t + 1);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to save follow-up.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <CardTitle>Monitor Renewals</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Expiring or recently lapsed memberships with 1-click renew and follow-up tracking.
            </p>
          </div>
        </div>
        <Button asChild size="sm" variant="secondary">
          <Link href="/renewals">Full renewals board →</Link>
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:min-w-52">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]" aria-hidden="true" />
          <input
            type="search"
            aria-label="Filter renewals"
            placeholder="Search member or code..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] py-1.5 pr-3 pl-9 text-sm"
          />
        </div>
        <select
          aria-label="Renewal window"
          value={windowDays}
          onChange={(e) => setWindowDays(Number(e.target.value))}
          className="min-h-10 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm"
        >
          <option value={7}>±7 days</option>
          <option value={14}>±14 days</option>
          <option value={30}>±30 days</option>
        </select>
        {activePlans.length > 0 ? (
          <select
            aria-label="Default quick renew plan"
            value={effectivePlanVer}
            onChange={(e) => setSelectedPlanVersionId(e.target.value)}
            className="min-h-10 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm"
          >
            {activePlans.map((p) => {
              const v = p.versions.at(-1);
              if (!v) return null;
              return (
                <option key={v.id} value={v.id}>
                  Quick renew: {p.name} ({formatMoneyMinor(v.priceMinor, v.currency)})
                </option>
              );
            })}
          </select>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs font-medium text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-2.5 text-xs font-medium text-[var(--color-success-text)]">
          {feedback}
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 text-sm text-[var(--color-text-secondary)]">
          No memberships due for renewal in the selected ±{windowDays}-day window.
        </p>
      ) : (
        <div className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)]">
          {rows.map((r) => (
            <div key={r.membershipId} className="space-y-2 p-3.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <button
                    type="button"
                    onClick={() => onOpenAccount(r.memberId)}
                    className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                  >
                    {r.memberName}
                  </button>
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    {r.memberCode} · Ends <strong className="tabular-nums">{r.endDate}</strong> ({r.status})
                    {r.openFollowUp ? ` · Last follow-up: ${r.openFollowUp.outcome}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setFollowUpMembershipId((cur) => (cur === r.membershipId ? null : r.membershipId))}
                  >
                    Log follow-up
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyId === r.membershipId}
                    onClick={() => void quickRenew(r)}
                  >
                    {busyId === r.membershipId ? "Renewing..." : "Renew & collect"}
                  </Button>
                </div>
              </div>

              {followUpMembershipId === r.membershipId ? (
                <form onSubmit={(e) => void logFollowUp(e, r.membershipId)} className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--color-bg-subtle)] p-2.5 text-xs">
                  <select
                    aria-label="Follow-up outcome"
                    value={outcome}
                    onChange={(e) => setOutcome(e.target.value)}
                    className="min-h-9 rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2"
                  >
                    <option value="contacted">Contacted</option>
                    <option value="will_renew">Will renew</option>
                    <option value="declined">Declined</option>
                    <option value="no_response">No response</option>
                  </select>
                  <input
                    aria-label="Follow-up note"
                    placeholder="Call or WhatsApp note..."
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="min-h-9 min-w-0 flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5"
                  />
                  <Button type="submit" size="sm" disabled={busyId === r.membershipId}>
                    Save
                  </Button>
                </form>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
