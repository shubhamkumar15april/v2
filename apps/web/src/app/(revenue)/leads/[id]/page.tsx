"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

interface LeadDetail {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  source: string;
  stage: string;
  trialAt: string | null;
  followUpOn: string | null;
  lostReason: string | null;
  convertedMemberId: string | null;
  version: number;
  activities: { id: string; type: string; note: string; occurredAt: string }[];
  matchingExistingMembers: { id: string; memberCode: string; displayName: string }[];
}

export default function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [nextStage, setNextStage] = useState("contacted");
  const [lostReason, setLostReason] = useState("");
  const [trialAt, setTrialAt] = useState("");
  const [actType, setActType] = useState("call");
  const [actNote, setActNote] = useState("");
  const [confirmMatchOpen, setConfirmMatchOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      const { data } = await apiFetch<LeadDetail>(`/api/v1/leads/${id}`);
      setLead(data);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load lead.");
    }
  }, [apiFetch, authenticated, demo, id]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void apiFetch<LeadDetail>(`/api/v1/leads/${id}`)
      .then(({ data }) => {
        if (active) setLead(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Lead not found.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, id]);

  const allowedStages =
    lead?.stage === "new"
      ? ["contacted", "lost"]
      : lead?.stage === "contacted"
        ? ["trial_booked", "lost"]
        : lead?.stage === "trial_booked"
          ? ["trial_booked", "lost"]
          : lead?.stage === "lost"
            ? ["contacted", "trial_booked"]
            : [];
  const resolvedNextStage = allowedStages.includes(nextStage) ? nextStage : (allowedStages[0] ?? "contacted");

  const handleStageChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/leads/${id}/stage`, {
        method: "POST",
        body: {
          stage: resolvedNextStage,
          lostReason: resolvedNextStage === "lost" ? lostReason.trim() : null,
          trialAt: resolvedNextStage === "trial_booked" && trialAt ? new Date(trialAt).toISOString() : null,
        },
      });
      setLostReason("");
      setFeedback(`Stage moved to ${resolvedNextStage.replaceAll("_", " ")}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to transition lead stage.");
    }
  };

  const handleAddActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/v1/leads/${id}/activities`, {
        method: "POST",
        body: { type: actType, note: actNote.trim() },
      });
      setActNote("");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to log activity.");
    }
  };

  const handleConvert = async (confirmExistingMemberId: string | null) => {
    setError(null);
    setFeedback(null);
    try {
      const { data } = await apiFetch<{ memberId: string; linkedExisting: boolean }>(`/api/v1/leads/${id}/convert`, {
        method: "POST",
        idempotencyKey: `conv-${id}-${confirmExistingMemberId ?? "new"}`,
        body: { confirmExistingMemberId, planVersionId: null, startDate: null },
      });
      setConfirmMatchOpen(false);
      setFeedback(
        data.linkedExisting
          ? "Lead linked to existing member record."
          : "Lead converted cleanly to a new member record.",
      );
      await load();
    } catch (err) {
      if (err instanceof ApiProblemError && err.status === 409 && lead?.matchingExistingMembers.length) {
        setConfirmMatchOpen(true);
      } else {
        setError(err instanceof ApiProblemError ? err.message : "Failed to convert lead.");
      }
    }
  };

  if (demo) {
    return (
      <Card>
        <CardTitle>Lead Detail (Demo)</CardTitle>
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Lead conversion runs in server mode.</p>
      </Card>
    );
  }

  if (!lead) {
    return (
      <div className="space-y-4">
        <PageHeader title="Lead Detail" backHref="/leads" backLabel="Leads" />
        {error ? <p role="alert" className="rounded-md bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">{error}</p> : <p className="text-sm">Loading lead...</p>}
      </div>
    );
  }

  const matchedMember = lead.matchingExistingMembers[0] ?? null;
  const allowedNextStages: Array<{ value: string; label: string }> =
    lead.stage === "new"
      ? [
          { value: "contacted", label: "Contacted" },
          { value: "lost", label: "Lost" },
        ]
      : lead.stage === "contacted"
        ? [
            { value: "trial_booked", label: "Trial booked" },
            { value: "lost", label: "Lost" },
          ]
        : lead.stage === "trial_booked" || lead.stage === "lost"
          ? [
              ...(lead.stage === "lost" ? [{ value: "contacted", label: "Contacted" }] : []),
              { value: "trial_booked", label: "Trial booked" },
              ...(lead.stage !== "lost" ? [{ value: "lost", label: "Lost" }] : []),
            ]
          : [];
  const effectiveNextStage = allowedNextStages.some((s) => s.value === nextStage)
    ? nextStage
    : (allowedNextStages[0]?.value ?? "");

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${lead.firstName} ${lead.lastName}`}
        subtitle={`${lead.phone}${lead.email ? ` · ${lead.email}` : ""} · Source: ${lead.source}`}
        backHref="/leads"
        backLabel="Leads"
        actions={
          <div className="flex flex-wrap gap-2">
            <StatusBadge tone={lead.stage === "won" ? "active" : lead.stage === "lost" ? "danger" : "scheduled"} label={lead.stage.replaceAll("_", " ")} />
          </div>
        }
      />

      {error ? <p role="alert" className="rounded-md bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">{error}</p> : null}
      {feedback ? <p role="status" className="rounded-md bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">{feedback}</p> : null}

      {lead.convertedMemberId ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-[var(--color-success)]/35 bg-[var(--color-success-bg)]">
          <p className="text-sm font-medium text-[var(--color-success-text)]">Converted to member record.</p>
          <Button asChild>
            <Link href={`/members/${lead.convertedMemberId}`}>Open member profile</Link>
          </Button>
        </Card>
      ) : (
        <Card className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <CardTitle>Convert to Member</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">
              {matchedMember
                ? `Existing member phone match detected: ${matchedMember.displayName} (${matchedMember.memberCode}).`
                : "Creates a new active member record atomically."}
            </p>
          </div>
          <Button
            type="button"
            onClick={() => {
              if (matchedMember) setConfirmMatchOpen(true);
              else void handleConvert(null);
            }}
          >
            {matchedMember ? `Link to ${matchedMember.memberCode}` : "Convert lead"}
          </Button>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {allowedNextStages.length > 0 ? (
        <Card>
          <CardTitle className="mb-3">Transition Stage</CardTitle>
          <form onSubmit={handleStageChange} className="space-y-3">
            <div>
              <label htmlFor="stage-sel" className="mb-1 block text-xs font-medium">
                Target stage
              </label>
              <select
                id="stage-sel"
                value={effectiveNextStage}
                onChange={(e) => setNextStage(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              >
                {allowedNextStages.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {effectiveNextStage === "trial_booked" ? (
              <div>
                <label htmlFor="trial-at" className="mb-1 block text-xs font-medium">
                  Trial appointment date/time
                </label>
                <input
                  id="trial-at"
                  type="datetime-local"
                  value={trialAt}
                  onChange={(e) => setTrialAt(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
            ) : null}
            {effectiveNextStage === "lost" ? (
              <div>
                <label htmlFor="lost-reason" className="mb-1 block text-xs font-medium">
                  Lost reason (required)
                </label>
                <input
                  id="lost-reason"
                  required
                  value={lostReason}
                  onChange={(e) => setLostReason(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
            ) : null}
            <Button type="submit">Update stage</Button>
          </form>
        </Card>
        ) : null}

        <Card>
          <CardTitle className="mb-3">Log Activity</CardTitle>
          <form onSubmit={handleAddActivity} className="space-y-3">
            <div>
              <label htmlFor="act-type" className="mb-1 block text-xs font-medium">
                Activity type
              </label>
              <select
                id="act-type"
                value={actType}
                onChange={(e) => setActType(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              >
                <option value="call">Phone call</option>
                <option value="visit">Gym visit</option>
                <option value="message">Message</option>
              </select>
            </div>
            <div>
              <label htmlFor="act-note" className="mb-1 block text-xs font-medium">
                Note (required)
              </label>
              <input
                id="act-note"
                required
                value={actNote}
                onChange={(e) => setActNote(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <Button type="submit" variant="secondary">
              Add activity
            </Button>
          </form>
        </Card>
      </div>

      <Card>
        <CardTitle className="mb-3">Activity Timeline</CardTitle>
        <ul className="space-y-2 text-sm">
          {lead.activities.map((a) => (
            <li key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-[var(--color-border)] pb-2">
              <div>
                <span className="font-semibold capitalize">{a.type.replaceAll("_", " ")}: </span>
                <span>{a.note}</span>
              </div>
              <span className="font-mono text-xs text-[var(--color-text-secondary)]">{a.occurredAt.slice(0, 19).replace("T", " ")}</span>
            </li>
          ))}
        </ul>
      </Card>

      {matchedMember ? (
        <ConfirmDialog
          open={confirmMatchOpen}
          onOpenChange={setConfirmMatchOpen}
          title="Existing member phone match"
          description={`Phone ${lead.phone} already belongs to ${matchedMember.displayName} (${matchedMember.memberCode}).`}
          consequence="Confirming links this lead to the existing member without creating a duplicate member record."
          confirmLabel={`Link lead to ${matchedMember.memberCode}`}
          destructive={false}
          onConfirm={() => void handleConvert(matchedMember.id)}
        />
      ) : null}
    </div>
  );
}
