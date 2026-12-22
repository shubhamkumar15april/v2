"use client";

import React, { useCallback, useEffect, useState } from "react";
import { WithQueryId } from "@/shared/routing/query-id";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { joinHref } from "@/modules/members";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { describeLeadActivity } from "../lib/activity-text";
import { addLeadActivity, convertLead, getLead, moveLeadStage, setLeadEmail, type LeadDetail } from "../api/leads";
import { formatStatus } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { zonedTimestamp } from "@/shared/lib/zoned-time";
import { RequiredMark } from "@/shared/ui/required-mark";

export default function LeadDetailScreen() {
  return <WithQueryId>{(id) => <LeadDetailView id={id} />}</WithQueryId>;
}

function LeadDetailView({ id }: { id: string }) {
  const router = useRouter();
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const timeZone = useBranchTimeZone();
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [nextStage, setNextStage] = useState("contacted");
  const [lostReason, setLostReason] = useState("");
  const [trialAt, setTrialAt] = useState("");
  const [actType, setActType] = useState("call");
  const [actNote, setActNote] = useState("");
  const [confirmMatchOpen, setConfirmMatchOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A lead may have no email, but a member needs one: asked for on the Convert card and saved to the lead first.
  const [convertEmail, setConvertEmail] = useState("");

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
    setError(null);
    setFeedback(null);
    try {
      await moveLeadStage(apiFetch, id, {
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

  const handleConvert = async (confirmExistingMemberId: string | null) => {
    setError(null);
    setFeedback(null);
    try {
      if (lead && !lead.email && !confirmExistingMemberId) {
        const email = convertEmail.trim();
        if (!email) {
          setError("Add the member's email to convert this lead.");
          return;
        }
        await setLeadEmail(apiFetch, id, lead.version, email);
        // Keep the new email and version, so a retry after a failed conversion does not re-send a stale version.
        setLead(await getLead(apiFetch, id));
      }
      const data = await convertLead(apiFetch, id, confirmExistingMemberId);
      setConfirmMatchOpen(false);
      // The join flow continues with the plan for the new (or linked) member.
      router.push(joinHref("plan", { memberId: data.memberId, leadId: id }));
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
        <CardTitle>Lead detail (Demo)</CardTitle>
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Lead conversion runs in server mode.</p>
      </Card>
    );
  }

  if (!lead) {
    return (
      <div className="space-y-4">
        <PageHeader title="Lead detail" backHref="/leads" />
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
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
      />

      {error ? (
        <p role="alert" className="rounded-md bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p
          role="status"
          className="rounded-md bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]"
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
            <CardTitle>Convert to member</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">
              {matchedMember
                ? `Existing member phone match detected: ${matchedMember.displayName} (${matchedMember.memberCode}).`
                : "Creates the member from this lead, then continues to plan, payment and invoice."}
            </p>
            {!matchedMember && !lead.email ? (
              <div className="mt-3 max-w-sm">
                <label htmlFor="convert-email" className="mb-1 block text-xs font-medium">
                  Member email
                  <RequiredMark />
                </label>
                <input
                  id="convert-email"
                  type="email"
                  value={convertEmail}
                  onChange={(e) => setConvertEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm"
                />
                <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">
                  This lead has no email. Members need one; it is saved to the lead too.
                </p>
              </div>
            ) : null}
          </div>
          <Button
            type="button"
            onClick={() => {
              if (matchedMember) setConfirmMatchOpen(true);
              else void handleConvert(null);
            }}
          >
            {matchedMember ? `Link to ${matchedMember.memberCode} & enroll` : "Convert & enroll"}
          </Button>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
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
                    Lost reason
                    <RequiredMark />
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
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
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
        <CardTitle className="mb-3">Activity timeline</CardTitle>
        <ul className="space-y-2 text-sm">
          {lead.activities.map((a) => (
            <li key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-[var(--color-border)] pb-2">
              <div>
                <span className="font-semibold capitalize">{formatStatus(a.type)}: </span>
                <span>{describeLeadActivity(a.type, a.note)}</span>
              </div>
              <span className="font-mono text-xs text-[var(--color-text-secondary)]">
                {zonedTimestamp(a.occurredAt, timeZone)}
              </span>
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
