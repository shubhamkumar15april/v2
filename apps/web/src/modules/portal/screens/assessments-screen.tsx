"use client";

import React, { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { MemberCombobox } from "@/modules/members";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { isDemoMode } from "@/shared/config/mode";
import { useApiRead } from "@/shared/api/use-api-read";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { portalMembers } from "../lib/portal-members";
import { HEALTH_NOTICE, HealthNotice } from "../components/health-notice";
import {
  createAssessment,
  getPortal,
  grantConsent,
  listAssessments,
  portalWorkspaceUrl,
  withdrawConsent,
  type PortalWorkspace,
} from "../api/portal";
import { RequiredMark } from "@/shared/ui/required-mark";
import { formatDate } from "@/shared/lib/format";

interface ConsentRow {
  id: string;
  purpose: string;
  evidenceNote: string;
  grantedAt: string;
  withdrawnAt: string | null;
}

interface AssessmentRow {
  id: string;
  assessedOn: string;
  measuresJson: string;
  notes: string | null;
  consentId: string | null;
}

function renderMeasures(raw: string) {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length === 0)
        return <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Erased / empty</p>;
      return (
        <div className="mt-2 flex flex-wrap gap-2">
          {entries.map(([k, v]) => (
            <span
              key={k}
              className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1 text-xs"
            >
              <span className="font-medium text-[var(--color-text-secondary)]">{k}:</span>{" "}
              <strong className="tabular-nums text-[var(--color-text-primary)]">{String(v ?? "—")}</strong>
            </span>
          ))}
        </div>
      );
    }
  } catch {
    // fallback below
  }
  return <p className="mt-1 text-xs text-[var(--color-text-secondary)]">{raw}</p>;
}

function AssessmentsContent() {
  const searchParams = useSearchParams();
  const requestedMemberId = searchParams.get("memberId");
  const demo = isDemoMode();
  const { user, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const asmView = prefs.views.assessments;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const assessmentFilter = filterOverride ?? asmView.defaultFilter;
  const [chosenMemberId, setSelectedMemberId] = useState("");

  const [evidenceNote, setEvidenceNote] = useState("");
  const [measuresJson, setMeasuresJson] = useState('{"weightKg":70}');
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const screen = useScreenRead<PortalWorkspace>(portalWorkspaceUrl("assessments", requestedMemberId), "portal");
  const portal = useApiRead(
    user?.role === "member" || user?.role === "trainer" ? "assessments/portal" : null,
    screen.feed("portal", getPortal, { main: true }),
    "Could not load your members.",
  );
  const { members, firstMemberId } = useMemo(
    () => portalMembers(portal.data, requestedMemberId),
    [portal.data, requestedMemberId],
  );
  const selectedMemberId = chosenMemberId || firstMemberId;
  const read = useApiRead(
    selectedMemberId ? `assessments/${selectedMemberId}` : null,
    screen.feed("assessments", (api) => listAssessments(api, selectedMemberId)),
    "Assessments unavailable.",
  );
  const items: AssessmentRow[] = useMemo(() => read.data?.items ?? [], [read.data]);
  const consents: ConsentRow[] = read.data?.consents ?? [];
  const hasActiveConsent = read.data?.hasActiveConsent ?? false;
  const disclaimer = read.data?.disclaimer || HEALTH_NOTICE;
  const shownError = error ?? portal.error ?? read.error;

  const handleGrantConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMemberId || submitting) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      await grantConsent(apiFetch, selectedMemberId, "assessments", evidenceNote.trim());
      setEvidenceNote("");
      setFeedback("Assessment consent recorded.");
      await read.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to record consent.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdrawConsent = async (consentId: string) => {
    if (submitting) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      await withdrawConsent(apiFetch, consentId);
      setFeedback("Consent withdrawn. New assessments are blocked.");
      await read.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to withdraw consent.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMemberId || submitting) return;
    setError(null);
    setFeedback(null);
    try {
      const parsed = JSON.parse(measuresJson.trim()) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setError('Measures JSON must be a JSON object, e.g. {"weightKg":70}.');
        return;
      }
    } catch {
      setError('Measures JSON must be valid JSON, e.g. {"weightKg":70}.');
      return;
    }
    setSubmitting(true);
    try {
      await createAssessment(apiFetch, selectedMemberId, {
        measuresJson: measuresJson.trim(),
        notes: notes.trim() || null,
        assessedOn: null,
      });
      setNotes("");
      setFeedback("Assessment recorded.");
      await read.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to record assessment.");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredItems = useMemo(() => {
    const filtered =
      assessmentFilter === "with_notes" ? items.filter((a) => Boolean(a.notes && a.notes.trim())) : items;
    return filtered.slice(0, asmView.pageSize);
  }, [asmView.pageSize, assessmentFilter, items]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Assessments & consent" subtitle="Consent-gated fitness assessments" />
        <HealthNotice />
        <Card>
          <CardTitle>Body assessments &amp; consent (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Consent-gated assessments run in server mode.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assessments & consent"
        subtitle="Fitness assessments, recorded only with member consent"
        actions={
          <ViewCustomizer
            sectionKey="assessments"
            title="Assessments"
            filterOptions={[
              { value: "all", label: "All assessments" },
              { value: "with_notes", label: "With trainer notes" },
            ]}
            onApplyFilter={setFilterOverride}
          />
        }
      />

      <HealthNotice text={disclaimer} />

      {shownError ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
          {shownError}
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

      {user?.role !== "trainer" && user?.role !== "member" ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Assessments are strictly restricted to the assigned Trainer and the Member.
          </p>
        </Card>
      ) : (
        <>
          {user.role === "trainer" ? (
            <Card>
              <MemberCombobox
                id="asm-member"
                label="Assigned member"
                value={selectedMemberId}
                onChange={(nextId) => setSelectedMemberId(nextId)}
                localOptions={members}
                placeholder={members.length === 0 ? "No assigned members" : "Search assigned member by name or code…"}
                disabled={members.length === 0}
                className="max-w-md"
              />
            </Card>
          ) : null}

          {selectedMemberId ? (
            <div className="grid gap-6 @3xl:grid-cols-2">
              <Card className="space-y-4">
                <div className="flex items-center justify-between">
                  <CardTitle>Assessment consent</CardTitle>
                  <StatusBadge
                    tone={hasActiveConsent ? "active" : "danger"}
                    label={hasActiveConsent ? "Active consent" : "No consent"}
                  />
                </div>

                {user.role === "member" ? (
                  <form onSubmit={handleGrantConsent} className="space-y-3">
                    <div>
                      <label htmlFor="cns-note" className="mb-1 block text-xs font-medium">
                        Evidence note
                        <RequiredMark />
                      </label>
                      <input
                        id="cns-note"
                        required
                        value={evidenceNote}
                        onChange={(e) => setEvidenceNote(e.target.value)}
                        placeholder="Signed paper form or portal confirmation"
                        className="field w-full"
                      />
                    </div>
                    <Button type="submit" variant="secondary" disabled={submitting}>
                      {submitting ? "Saving…" : "Grant consent"}
                    </Button>
                  </form>
                ) : (
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Consent is granted or withdrawn directly by the member in their Self-Service Portal.
                  </p>
                )}

                {consents.length > 0 ? (
                  <ul className="space-y-2 border-t border-[var(--color-border)] pt-3 text-xs">
                    {consents.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-medium">{c.evidenceNote}</p>
                          <p className="text-[var(--color-text-secondary)]">
                            Granted {formatDate(c.grantedAt)}
                            {c.withdrawnAt ? ` · Withdrawn ${formatDate(c.withdrawnAt)}` : ""}
                          </p>
                        </div>
                        {user.role === "member" && !c.withdrawnAt ? (
                          <Button
                            type="button"
                            variant="dangerOutline"
                            disabled={submitting}
                            onClick={() => void handleWithdrawConsent(c.id)}
                          >
                            Withdraw
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </Card>

              {user.role === "trainer" ? (
                <Card>
                  <CardTitle className="mb-3">Record assessment</CardTitle>
                  <form onSubmit={handleCreateAssessment} className="space-y-3">
                    <div>
                      <label htmlFor="asm-measures" className="mb-1 block text-xs font-medium">
                        Measures JSON
                      </label>
                      <textarea
                        id="asm-measures"
                        rows={3}
                        value={measuresJson}
                        onChange={(e) => setMeasuresJson(e.target.value)}
                        className="field w-full"
                      />
                    </div>
                    <div>
                      <label htmlFor="asm-notes" className="mb-1 block text-xs font-medium">
                        Notes
                      </label>
                      <input
                        id="asm-notes"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        className="field w-full"
                      />
                    </div>
                    <Button type="submit" disabled={!hasActiveConsent || submitting}>
                      {submitting ? "Saving…" : "Save assessment"}
                    </Button>
                  </form>
                </Card>
              ) : null}
            </div>
          ) : null}

          <Card>
            <CardTitle className="mb-3">Recorded assessments</CardTitle>
            {filteredItems.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">No assessments match the selected view.</p>
            ) : (
              <div className={asmView.density === "compact" ? "space-y-1.5" : "space-y-2"}>
                {filteredItems.map((a) => (
                  <div
                    key={a.id}
                    className={`rounded-md border border-[var(--color-border)] text-sm ${asmView.density === "compact" ? "p-2" : "p-3"}`}
                  >
                    <p className="font-mono text-xs font-semibold">{a.assessedOn}</p>
                    {renderMeasures(a.measuresJson)}
                    {a.notes ? <p className="mt-1 text-xs">{a.notes}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

export default function AssessmentsScreen() {
  return (
    <Suspense fallback={null}>
      <AssessmentsContent />
    </Suspense>
  );
}
