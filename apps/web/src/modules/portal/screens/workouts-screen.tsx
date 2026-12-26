"use client";

import React, { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { MemberCombobox } from "@/modules/members";
import { VideoLibrary } from "@/modules/media";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { isDemoMode } from "@/shared/config/mode";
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
  const demo = isDemoMode();
  const { user, apiFetch } = useSession();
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
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const screen = useScreenRead<PortalWorkspace>(portalWorkspaceUrl("workouts", requestedMemberId), "portal");
  const portal = useApiRead(
    user?.role === "member" || user?.role === "trainer" ? "workouts/portal" : null,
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
    const filtered = plans.filter((p) => {
      if (planFilter === "published") return p.versions.some((v) => v.published);
      if (planFilter === "draft") return p.versions.every((v) => !v.published);
      return true;
    });
    return filtered.slice(0, wrkView.pageSize);
  }, [planFilter, plans, wrkView.pageSize]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Workout plans" subtitle="Build workout plans; each published version is kept as-is" />
        <HealthNotice />
        <Card>
          <CardTitle>Workout plans (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Versioned workout plans run in server mode for assigned Trainers and Members.
          </p>
        </Card>
        <VideoLibrary kind="exercise" title="Exercise videos" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workout plans"
        subtitle="Build workout plans; each published version is kept as-is"
        actions={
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
      />

      <HealthNotice text={disclaimer} />

      <VideoLibrary kind="exercise" title="Exercise videos" emptyText="No exercise videos yet." />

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
            Workout plans are restricted to the assigned Trainer and the Member.
          </p>
        </Card>
      ) : (
        <>
          {user.role === "trainer" ? (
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

          {user.role === "trainer" && selectedMemberId ? (
            <Card>
              <CardTitle className="mb-3">Create workout plan (v1 draft)</CardTitle>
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
                <Button type="submit">Create draft plan</Button>
              </form>
            </Card>
          ) : null}

          <div className={wrkView.density === "compact" ? "space-y-2.5" : "space-y-4"}>
            {filteredPlans.length === 0 ? (
              <Card>
                <p className="text-sm text-[var(--color-text-secondary)]">No workout plans match the selected view.</p>
              </Card>
            ) : null}
            {filteredPlans.map((p) => (
              <Card key={p.id} className={wrkView.density === "compact" ? "space-y-2 p-4" : "space-y-3"}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>{p.title}</CardTitle>
                  {user.role === "trainer" ? (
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
                        {user.role === "trainer" && !v.published ? (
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
        </>
      )}
    </div>
  );
}

export default function WorkoutsScreen() {
  return (
    <Suspense fallback={null}>
      <WorkoutsContent />
    </Suspense>
  );
}
