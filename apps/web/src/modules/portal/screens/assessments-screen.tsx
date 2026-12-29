"use client";

import { useCan } from "@/shared/auth/access";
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
import { DemoData } from "@/shared/auth/demo-data";
import { Notice } from "@/shared/ui/notice";
import { FormSheet } from "@/shared/ui/form-sheet";
import { NoMatches } from "@/shared/ui/empty-state";
import { Activity, Plus } from "lucide-react";
import { ListFooter, useShownRows } from "@/shared/ui/list-footer";
import { FilterBar, FilterCheck } from "@/shared/ui/filter-bar";
import { Toast } from "@/shared/ui/toast";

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

/** "weightKg" as "Weight (kg)", "bodyFatPercent" as "Body fat (%)"; any other name in plain words. */
function measureLabel(key: string): string {
  const unit = /(Kg|Cm|Percent)$/.exec(key)?.[1];
  const words = (unit ? key.slice(0, -unit.length) : key)
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();
  const name = words.charAt(0).toUpperCase() + words.slice(1);
  return unit ? `${name} (${unit === "Percent" ? "%" : unit.toLowerCase()})` : name;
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
              <span className="font-medium text-[var(--color-text-secondary)]">{measureLabel(k)}:</span>{" "}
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
  const { user, apiFetch } = useSession();
  const can = useCan();
  const { prefs } = useCustomization();
  const asmView = prefs.views.assessments;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const assessmentFilter = filterOverride ?? asmView.defaultFilter;
  const [chosenMemberId, setSelectedMemberId] = useState("");

  const [evidenceNote, setEvidenceNote] = useState("");
  const [measuresJson, setMeasuresJson] = useState('{"weightKg":70}');
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const screen = useScreenRead<PortalWorkspace>(portalWorkspaceUrl("assessments", requestedMemberId), "portal");
  const portal = useApiRead(
    can("portal.use") ? "assessments/portal" : null,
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
      setAdding(false);
      setFeedback("Assessment recorded.");
      await read.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to record assessment.");
    } finally {
      setSubmitting(false);
    }
  };

  const matching = useMemo(
    () => (assessmentFilter === "with_notes" ? items.filter((a) => Boolean(a.notes && a.notes.trim())) : items),
    [assessmentFilter, items],
  );
  const shown = useShownRows(matching, asmView.pageSize);
  const filteredItems = shown.rows;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assessments"
        subtitle="Fitness assessments, recorded only with member consent"
        actions={
          <>
            {can("health.record") && selectedMemberId ? (
              <Button
                type="button"
                disabled={!hasActiveConsent}
                title={hasActiveConsent ? undefined : "The member has not given consent."}
                onClick={() => {
                  setError(null);
                  setAdding(true);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Record assessment
              </Button>
            ) : null}
          </>
        }
      />

      <HealthNotice text={disclaimer} />

      <Notice tone="error">{adding ? null : shownError}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      {!user || !can("portal.use") ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Assessments are strictly restricted to the assigned Trainer and the Member.
          </p>
        </Card>
      ) : (
        <>
          {can("health.record") ? (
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

          <div className="grid items-start gap-6 @5xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            {selectedMemberId ? (
              <Card className="space-y-4 @5xl:order-last">
                <div className="flex items-center justify-between">
                  <CardTitle>Assessment consent</CardTitle>
                  <StatusBadge
                    tone={hasActiveConsent ? "active" : "danger"}
                    label={hasActiveConsent ? "Active consent" : "No consent"}
                  />
                </div>

                {can("health.own") ? (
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
                        {can("health.own") && !c.withdrawnAt ? (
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
            ) : null}

            <Card>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <CardTitle>Recorded assessments</CardTitle>
                <FilterBar>
                  <FilterCheck
                    label="With trainer notes"
                    checked={assessmentFilter === "with_notes"}
                    onChange={(on) => setFilterOverride(on ? "with_notes" : "all")}
                  />
                  <ViewCustomizer
                    sectionKey="assessments"
                    title="Assessments"
                    filterOptions={[
                      { value: "all", label: "All assessments" },
                      { value: "with_notes", label: "With trainer notes" },
                    ]}
                    onApplyFilter={setFilterOverride}
                  />
                </FilterBar>
              </div>
              {filteredItems.length === 0 ? (
                <NoMatches
                  what="assessments"
                  active={assessmentFilter === "with_notes"}
                  onClear={() => setFilterOverride("all")}
                  icon={Activity}
                />
              ) : (
                <div className={asmView.density === "compact" ? "space-y-1.5" : "space-y-2"}>
                  {filteredItems.map((a) => (
                    <div
                      key={a.id}
                      className={`rounded-md border border-[var(--color-border)] text-sm ${asmView.density === "compact" ? "p-2" : "p-3"}`}
                    >
                      <p className="tabular-nums text-xs font-semibold">{formatDate(a.assessedOn)}</p>
                      {renderMeasures(a.measuresJson)}
                      {a.notes ? <p className="mt-1 text-xs">{a.notes}</p> : null}
                    </div>
                  ))}
                </div>
              )}
              <ListFooter {...shown.footer} label="Show more assessments" className="mt-4" />
            </Card>
          </div>
        </>
      )}

      <FormSheet open={adding} onOpenChange={setAdding} title="Record assessment" error={error}>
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
            <input id="asm-notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="field w-full" />
          </div>
          <Button type="submit" className="w-full" disabled={!hasActiveConsent || submitting}>
            {submitting ? "Saving…" : "Save assessment"}
          </Button>
        </form>
      </FormSheet>
    </div>
  );
}

export default function AssessmentsScreen() {
  return (
    <DemoData>
      <Suspense fallback={null}>
        <AssessmentsContent />
      </Suspense>
    </DemoData>
  );
}
