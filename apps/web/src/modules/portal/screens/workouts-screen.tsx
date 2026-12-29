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
import { VideoLibrary } from "@/modules/media";
import { WhenVisible } from "@/shared/ui/when-visible";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { useApiRead } from "@/shared/api/use-api-read";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { portalMembers } from "../lib/portal-members";
import { HEALTH_NOTICE, HealthNotice } from "../components/health-notice";
import {
  createWorkoutPlan,
  createWorkoutPlanVersion,
  getPortal,
  listWorkoutPlans,
  portalWorkspaceUrl,
  publishWorkoutPlanVersion,
  type PortalWorkspace,
} from "../api/portal";
import { formatStatus } from "@/shared/lib/format";
import { RequiredMark } from "@/shared/ui/required-mark";
import { DemoData } from "@/shared/auth/demo-data";
import { Notice } from "@/shared/ui/notice";
import { FormSheet } from "@/shared/ui/form-sheet";
import { NoMatches } from "@/shared/ui/empty-state";
import { Dumbbell, Plus } from "lucide-react";
import { ListFooter, useShownRows } from "@/shared/ui/list-footer";
import { FilterBar, FilterSelect } from "@/shared/ui/filter-bar";
import { Toast } from "@/shared/ui/toast";

interface WorkoutPlanItem {
  id: string;
  title: string;
  trainerId: string;
  versions: {
    id: string;
    versionNo: number;
    contentJson: string;
    published: boolean;
    publishedAt: string | null;
    createdAt: string;
  }[];
}

function renderWorkoutSummary(raw: string) {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length > 0) {
        return (
          <div className="mt-2 grid gap-2 @xl:grid-cols-2">
            {entries.map(([k, v]) => (
              <div
                key={k}
                className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2 text-xs"
              >
                <p className="font-semibold text-[var(--color-text-primary)]">{formatStatus(k)}</p>
                <p className="mt-0.5 text-[var(--color-text-secondary)]">
                  {typeof v === "object" ? JSON.stringify(v) : String(v ?? "—")}
                </p>
              </div>
            ))}
          </div>
        );
      }
    }
  } catch {
    // plain text fallback below
  }
  return <p className="mt-2 text-xs text-[var(--color-text-secondary)]">{raw}</p>;
}

function WorkoutsContent() {
  const searchParams = useSearchParams();
  const requestedMemberId = searchParams.get("memberId");
  const { user, apiFetch } = useSession();
  const can = useCan();
  const { prefs } = useCustomization();
  const wrkView = prefs.views.workouts;
  const [planFilterOverride, setPlanFilterOverride] = useState<string | null>(null);
  const planFilter = planFilterOverride ?? wrkView.defaultFilter;
  const [chosenMemberId, setSelectedMemberId] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState('{"day1":"Squat 5x5"}');
  const [editPlanId, setEditPlanId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const screen = useScreenRead<PortalWorkspace>(portalWorkspaceUrl("workouts", requestedMemberId), "portal");
  const portal = useApiRead(
    can("portal.use") ? "workouts/portal" : null,
    screen.feed("portal", getPortal, { main: true }),
    "Could not load your members.",
  );
  const { members, firstMemberId } = useMemo(
    () => portalMembers(portal.data, requestedMemberId),
    [portal.data, requestedMemberId],
  );
  const selectedMemberId = chosenMemberId || firstMemberId;
  const read = useApiRead(
    selectedMemberId ? `workouts/${selectedMemberId}` : null,
    screen.feed("workouts", (api) => listWorkoutPlans(api, selectedMemberId)),
    "Workout plans unavailable.",
  );
  const plans: WorkoutPlanItem[] = useMemo(() => read.data?.items ?? [], [read.data]);
  const disclaimer = read.data?.disclaimer || HEALTH_NOTICE;
  const shownError = error ?? portal.error ?? read.error;

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMemberId || submitting) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      await createWorkoutPlan(apiFetch, selectedMemberId, { title: newTitle.trim(), contentJson: newContent.trim() });
      setNewTitle("");
      setAdding(false);
      setFeedback("Draft workout plan created.");
      await read.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create workout plan.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateVersion = async (e: React.FormEvent, planId: string) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      await createWorkoutPlanVersion(apiFetch, planId, editContent.trim());
      setEditPlanId(null);
      setEditContent("");
      setFeedback("New draft version created without altering published history.");
      await read.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create version.");
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublish = async (planId: string, versionId: string) => {
    if (submitting) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      await publishWorkoutPlanVersion(apiFetch, planId, versionId);
      setFeedback("Workout plan version published.");
      await read.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to publish version.");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredPlans = useMemo(() => {
    return plans.filter((p) => {
      if (planFilter === "published") return p.versions.some((v) => v.published);
      if (planFilter === "draft") return p.versions.every((v) => !v.published);
      return true;
    });
  }, [planFilter, plans]);
  const shown = useShownRows(filteredPlans, wrkView.pageSize);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workouts"
        subtitle="Build workout plans; each published version is kept as-is"
        actions={
          <>
            {can("health.record") && selectedMemberId ? (
              <Button
                type="button"
                onClick={() => {
                  setError(null);
                  setAdding(true);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New plan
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
            Workout plans are restricted to the assigned Trainer and the Member.
          </p>
        </Card>
      ) : (
        <>
          {can("health.record") ? (
            <Card>
              <MemberCombobox
                id="wrk-member"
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

          <FilterBar
            view={
              <ViewCustomizer
                sectionKey="workouts"
                title="Workout plans"
                filterOptions={[
                  { value: "all", label: "All plans" },
                  { value: "published", label: "Has published version" },
                  { value: "draft", label: "Drafts only" },
                ]}
                onApplyFilter={setPlanFilterOverride}
              />
            }
          >
            <FilterSelect label="Plans" value={planFilter} neutral="all" onChange={setPlanFilterOverride}>
              <option value="all">All plans</option>
              <option value="published">Has published version</option>
              <option value="draft">Drafts only</option>
            </FilterSelect>
          </FilterBar>

          <div className={`grid items-start @5xl:grid-cols-2 ${wrkView.density === "compact" ? "gap-3" : "gap-5"}`}>
            {filteredPlans.length === 0 ? (
              <NoMatches
                what="workout plans"
                active={planFilter !== "all"}
                onClear={() => setPlanFilterOverride("all")}
                icon={Dumbbell}
              />
            ) : null}
            {shown.rows.map((p) => (
              <Card key={p.id} className={wrkView.density === "compact" ? "space-y-2 p-4" : "space-y-3"}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>{p.title}</CardTitle>
                  {can("health.record") ? (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setEditPlanId((prev) => (prev === p.id ? null : p.id));
                        setEditContent(p.versions.at(-1)?.contentJson ?? "{}");
                      }}
                    >
                      New draft version
                    </Button>
                  ) : null}
                </div>

                {editPlanId === p.id ? (
                  <form
                    onSubmit={(e) => void handleCreateVersion(e, p.id)}
                    className="space-y-2 border-t border-[var(--color-border)] pt-3"
                  >
                    <label htmlFor={`wrk-edit-${p.id}`} className="block text-xs font-medium">
                      New version content JSON
                    </label>
                    <textarea
                      id={`wrk-edit-${p.id}`}
                      rows={3}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="field w-full"
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button type="submit" disabled={submitting}>
                        {submitting ? "Saving…" : "Save new draft version"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={submitting}
                        onClick={() => {
                          setEditPlanId(null);
                          setEditContent("");
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : null}

                <div className="space-y-2">
                  {p.versions.map((v) => (
                    <div key={v.id} className="rounded-md border border-[var(--color-border)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold">v{v.versionNo}</span>
                          <StatusBadge
                            tone={v.published ? "active" : "warning"}
                            label={v.published ? "Published" : "Draft"}
                          />
                        </div>
                        {can("health.record") && !v.published ? (
                          <Button type="button" onClick={() => void handlePublish(p.id, v.id)}>
                            Publish v{v.versionNo}
                          </Button>
                        ) : null}
                      </div>
                      {renderWorkoutSummary(v.contentJson)}
                    </div>
                  ))}
                </div>
              </Card>
            ))}
          </div>
          {shown.footer.hasMore ? <ListFooter {...shown.footer} label="Show more plans" /> : null}
        </>
      )}

      <WhenVisible>
        <VideoLibrary kind="exercise" title="Exercise videos" emptyText="No exercise videos yet." />
      </WhenVisible>

      <FormSheet
        open={adding}
        onOpenChange={setAdding}
        title="New plan"
        description="Saved as a draft. The member sees it once you publish it."
        error={error}
      >
        <form onSubmit={handleCreatePlan} className="space-y-3">
          <div>
            <label htmlFor="wrk-title" className="mb-1 block text-xs font-medium">
              Title
              <RequiredMark />
            </label>
            <input
              id="wrk-title"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              className="field w-full"
            />
          </div>
          <div>
            <label htmlFor="wrk-json" className="mb-1 block text-xs font-medium">
              Exercises JSON
            </label>
            <textarea
              id="wrk-json"
              rows={3}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              className="field w-full"
            />
          </div>
          <Button type="submit" className="w-full" loading={submitting}>
            Create draft plan
          </Button>
        </form>
      </FormSheet>
    </div>
  );
}

export default function WorkoutsScreen() {
  return (
    <DemoData>
      <Suspense fallback={null}>
        <WorkoutsContent />
      </Suspense>
    </DemoData>
  );
}
