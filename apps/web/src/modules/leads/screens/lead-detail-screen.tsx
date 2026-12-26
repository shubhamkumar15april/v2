"use client";

import React, { useCallback, useEffect, useState } from "react";
import { WithQueryId } from "@/shared/routing/query-id";
import Link from "next/link";
import { joinHref } from "@/modules/members";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { describeLeadActivity } from "../lib/activity-text";
import { addLeadActivity, getLead, moveLeadStage, updateLead, type LeadDetail } from "../api/leads";
import { LeadProfileCard } from "../components/lead-profile-card";
import { formatStatus, formatDateTime } from "@/shared/lib/format";
import { useBranchTimeZone, useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { RequiredMark } from "@/shared/ui/required-mark";

export default function LeadDetailScreen() {
  return <WithQueryId>{(id) => <LeadDetailView id={id} />}</WithQueryId>;
}

function LeadDetailView({ id }: { id: string }) {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const timeZone = useBranchTimeZone();
  const today = useBranchToday();
  const editMode = useEditMode();
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [nextStage, setNextStage] = useState("contacted");
  const [lostReason, setLostReason] = useState("");
  const [trialAt, setTrialAt] = useState("");
  const [actType, setActType] = useState("call");
  const [actNote, setActNote] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      setLead(await getLead(apiFetch, id));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load lead.");
    }
  }, [apiFetch, authenticated, demo, id]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void getLead(apiFetch, id)
      .then((data) => {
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
    if (!lead) return;
    setError(null);
    setFeedback(null);
    try {
      await moveLeadStage(apiFetch, id, lead.version, {
        stage: resolvedNextStage,
        lostReason: resolvedNextStage === "lost" ? lostReason.trim() : null,
        trialAt: resolvedNextStage === "trial_booked" && trialAt ? new Date(trialAt).toISOString() : null,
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
      await addLeadActivity(apiFetch, id, actType, actNote.trim());
      setActNote("");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to log activity.");
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Lead detail" backHref="/leads" />
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Leads run in server mode.</p>
        </Card>
      </div>
    );
  }

  if (!lead) {
    return (
      <div className="space-y-6">
        <PageHeader title="Lead detail" backHref="/leads" />
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
          >
            {error}
          </p>
        ) : (
          <p className="text-sm">Loading lead...</p>
        )}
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
        subtitle={`${lead.phone}${lead.email ? ` · ${lead.email}` : ""} · Source: ${formatStatus(lead.source)}`}
        breadcrumbs={[
          { label: "Members", href: "/members" },
          { label: "Leads", href: "/leads" },
          { label: `${lead.firstName} ${lead.lastName}` },
        ]}
        status={
          <StatusBadge
            tone={lead.stage === "won" ? "active" : lead.stage === "lost" ? "danger" : "scheduled"}
            label={formatStatus(lead.stage)}
          />
        }
        // Once the lead is a member, the member's profile is the record to change.
        actions={lead.convertedMemberId ? null : <EditModeSwitch mode={editMode} />}
      />

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]"
        >
          {feedback}
        </p>
      ) : null}

      {lead.convertedMemberId ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-[var(--color-success)]/35 bg-[var(--color-success-bg)]">
          <p className="text-sm font-medium text-[var(--color-success-text)]">Converted to member record.</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="secondary">
              <Link href={`/members/view?id=${encodeURIComponent(lead.convertedMemberId)}`}>Open member profile</Link>
            </Button>
            <Button asChild>
              <Link href={joinHref("plan", { memberId: lead.convertedMemberId, leadId: id })}>Enroll in a plan</Link>
            </Button>
          </div>
        </Card>
      ) : (
        <Card className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <CardTitle>Ready to join?</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">
              {matchedMember
                ? `This mobile number belongs to ${matchedMember.displayName} (${matchedMember.memberCode}). You can link the lead to that member.`
                : "The lead becomes a member when you save the plan and payment."}
            </p>
          </div>
          <Button asChild>
            <Link href={`/members/new?leadId=${encodeURIComponent(id)}`}>Enroll and pay</Link>
          </Button>
        </Card>
      )}

      <LeadProfileCard
        mode={editMode}
        lead={lead}
        today={today}
        onSave={async (values) => {
          setFeedback(null);
          try {
            await updateLead(apiFetch, id, lead.version, values);
          } catch (err) {
            return err instanceof ApiProblemError ? err.message : "The enquiry was not saved.";
          }
          editMode.finish();
          setFeedback("Enquiry saved.");
          await load();
          return null;
        }}
      />

      <div className="grid gap-6 @3xl:grid-cols-2">
        {allowedNextStages.length > 0 ? (
          <Card>
            <CardTitle className="mb-3">Transition stage</CardTitle>
            <form onSubmit={handleStageChange} className="space-y-3">
              <div>
                <label htmlFor="stage-sel" className="mb-1 block text-xs font-medium">
                  Target stage
                </label>
                <select
                  id="stage-sel"
                  value={effectiveNextStage}
                  onChange={(e) => setNextStage(e.target.value)}
                  className="field w-full"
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
                    className="field w-full"
                  />
                </div>
              ) : null}
              {effectiveNextStage === "lost" ? (
                <div>
                  <label htmlFor="lost-reason" className="mb-1 block text-xs font-medium">
                    Lost reason
                    <RequiredMark />
                  </label>
                  <input
                    id="lost-reason"
                    required
                    value={lostReason}
                    onChange={(e) => setLostReason(e.target.value)}
                    className="field w-full"
                  />
                </div>
              ) : null}
              <Button type="submit">Update stage</Button>
            </form>
          </Card>
        ) : null}

        <Card>
          <CardTitle className="mb-3">Log activity</CardTitle>
          <form onSubmit={handleAddActivity} className="space-y-3">
            <div>
              <label htmlFor="act-type" className="mb-1 block text-xs font-medium">
                Activity type
              </label>
              <select
                id="act-type"
                value={actType}
                onChange={(e) => setActType(e.target.value)}
                className="field w-full"
              >
                <option value="call">Phone call</option>
                <option value="visit">Gym visit</option>
                <option value="message">Message</option>
              </select>
            </div>
            <div>
              <label htmlFor="act-note" className="mb-1 block text-xs font-medium">
                Note
                <RequiredMark />
              </label>
              <input
                id="act-note"
                required
                value={actNote}
                onChange={(e) => setActNote(e.target.value)}
                className="field w-full"
              />
            </div>
            <Button type="submit" variant="secondary">
              Add activity
            </Button>
          </form>
        </Card>
      </div>

      <Card>
        <CardTitle className="mb-3">Activity timeline</CardTitle>
        <ul className="space-y-2 text-sm">
          {lead.activities.map((a) => (
            <li key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-[var(--color-border)] pb-2">
              <div>
                <span className="font-semibold">{formatStatus(a.type)}: </span>
                <span>{describeLeadActivity(a.type, a.note)}</span>
              </div>
              <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                {formatDateTime(a.occurredAt, timeZone)}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
