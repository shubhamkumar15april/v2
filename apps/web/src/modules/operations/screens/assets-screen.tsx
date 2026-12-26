"use client";

import React, { useMemo, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { RecordFieldsForm } from "@/shared/ui/record-fields-form";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { useApiPages, useApiRead } from "@/shared/api/use-api-read";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { isDemoMode } from "@/shared/config/mode";
import {
  assetsWorkspaceUrl,
  createAsset,
  createMaintenanceTask,
  listAssetPage,
  listAssets,
  listMaintenanceTasks,
  listStaffOptions,
  renameAsset,
  setAssetStatus,
  setMaintenanceStatus,
  type Asset as AssetRow,
  type AssetsWorkspace,
  type MaintenanceTask as MaintenanceRow,
} from "../api/assets";
import { formatDate, formatStatus } from "@/shared/lib/format";
import { useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { RequiredMark } from "@/shared/ui/required-mark";

export default function AssetsScreen() {
  const demo = isDemoMode();
  const { user, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const astView = prefs.views.assets;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const viewFilter = filterOverride ?? astView.defaultFilter;
  const [assetTag, setAssetTag] = useState("");
  const [assetName, setAssetName] = useState("");
  const [location, setLocation] = useState("");
  const [serialNumber, setSerialNumber] = useState("");

  const [chosenAssetId, setTaskAssetId] = useState("");
  const [taskDesc, setTaskDesc] = useState("");
  const branchToday = useBranchToday();
  const [taskDueOn, setTaskDueOn] = useState(branchToday);
  const [taskAssignee, setTaskAssignee] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const editMode = useEditMode();

  const canManage = user?.role === "owner" || user?.role === "manager";

  // Independent reads: the registry, the task list and the assignee names each load, fail and retry on their own.
  const screen = useScreenRead<AssetsWorkspace>(assetsWorkspaceUrl({ limit: astView.pageSize }), "maintenance");
  const registry = useApiRead(
    "assets",
    (api) => listAssets(api, screen.pages("assets", listAssetPage)),
    "Failed to load assets.",
  );
  const maintenance = useApiPages(
    `maintenance/${astView.pageSize}`,
    screen.pages("maintenance", (api, cursor) => listMaintenanceTasks(api, { limit: astView.pageSize, cursor }), {
      main: true,
    }),
    "Failed to load maintenance tasks.",
  );
  const staff = useApiRead(
    canManage ? "assets/staff" : null,
    screen.feed("staff", listStaffOptions),
    "Could not load staff names.",
  );
  const assets = useMemo(() => registry.data ?? [], [registry.data]);
  const tasks = maintenance.items;
  const users = staff.data?.items ?? [];
  const taskAssetId = chosenAssetId || assets[0]?.id || "";
  const [shownAssets, setShownAssets] = useState<number>(astView.pageSize);

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      await createAsset(apiFetch, {
        assetTag: assetTag.trim(),
        name: assetName.trim(),
        serialNumber: serialNumber.trim() || null,
        location: location.trim(),
        purchaseDate: null,
        warrantyUntil: null,
      });
      setAssetTag("");
      setAssetName("");
      setSerialNumber("");
      setLocation("");
      setFeedback("Asset registered.");
      await registry.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create asset.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleAssetStatus = async (a: AssetRow, nextStatus: AssetRow["status"]) => {
    setError(null);
    setFeedback(null);
    try {
      await setAssetStatus(apiFetch, a, nextStatus);
      setFeedback(`Asset ${a.assetTag} updated to ${nextStatus.replaceAll("_", " ")}.`);
      await registry.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update asset.");
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskAssetId || submitting) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      await createMaintenanceTask(apiFetch, {
        assetId: taskAssetId,
        description: taskDesc.trim(),
        dueOn: taskDueOn,
        assigneeUserId: taskAssignee || null,
      });
      setTaskDesc("");
      setFeedback("Maintenance task created.");
      await maintenance.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create maintenance task.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateTaskStatus = async (t: MaintenanceRow, status: MaintenanceRow["status"]) => {
    setError(null);
    setFeedback(null);
    try {
      await setMaintenanceStatus(apiFetch, t, status);
      setFeedback(`Maintenance task marked ${status.replaceAll("_", " ")}.`);
      await maintenance.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update maintenance task.");
    }
  };

  const matchingAssets = viewFilter === "out_of_service" ? assets.filter((a) => a.status === "out_of_service") : assets;
  const displayedAssets = matchingAssets.slice(0, Math.max(shownAssets, astView.pageSize));
  const overdueOnly = viewFilter === "overdue_tasks";
  const displayedTasks = overdueOnly ? tasks.filter((t) => t.overdue && t.status !== "done") : tasks;
  // Overdue tasks sort first, so once another task shows up there are no more of them to load.
  const moreTasksCanMatch = !overdueOnly || displayedTasks.length === tasks.length;

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Equipment" subtitle="Track equipment, its condition and overdue servicing" />
        <Card>
          <CardTitle>Assets &amp; maintenance (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Equipment registry and maintenance tasks run in server mode.
          </p>
        </Card>
      </div>
    );
  }

  const showLocation = !astView.hiddenColumns.includes("location");
  const showStatus = !astView.hiddenColumns.includes("status");
  const showActions = canManage && !astView.hiddenColumns.includes("actions");
  const cellPad = astView.density === "compact" ? "py-1.5" : "";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Equipment"
        subtitle="Track equipment, its condition and overdue servicing"
        actions={
          <>
            {canManage ? <EditModeSwitch mode={editMode} /> : null}
            <ViewCustomizer
              sectionKey="assets"
              title="Equipment"
              columns={[
                { id: "location", label: "Location" },
                { id: "status", label: "Status" },
                { id: "actions", label: "Actions" },
              ]}
              filterOptions={[
                { value: "all", label: "All assets & tasks" },
                { value: "out_of_service", label: "Out-of-service equipment" },
                { value: "overdue_tasks", label: "Overdue tasks only" },
              ]}
              onApplyFilter={setFilterOverride}
            />
          </>
        }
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

      {canManage ? (
        <div className="grid gap-6 @3xl:grid-cols-2">
          <Card>
            <CardTitle className="mb-3">Register asset</CardTitle>
            <form onSubmit={handleCreateAsset} className="grid gap-3 @xl:grid-cols-2">
              <div>
                <label htmlFor="ast-tag" className="mb-1 block text-xs font-medium">
                  Asset tag (unique, required)
                </label>
                <input
                  id="ast-tag"
                  required
                  value={assetTag}
                  onChange={(e) => setAssetTag(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="ast-name" className="mb-1 block text-xs font-medium">
                  Name
                  <RequiredMark />
                </label>
                <input
                  id="ast-name"
                  required
                  value={assetName}
                  onChange={(e) => setAssetName(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="ast-loc" className="mb-1 block text-xs font-medium">
                  Location
                </label>
                <input
                  id="ast-loc"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="ast-sn" className="mb-1 block text-xs font-medium">
                  Serial number
                </label>
                <input
                  id="ast-sn"
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div className="@xl:col-span-2">
                <Button type="submit">Register asset</Button>
              </div>
            </form>
          </Card>

          <Card>
            <CardTitle className="mb-3">Schedule maintenance</CardTitle>
            <form onSubmit={handleCreateTask} className="space-y-3">
              <div>
                <label htmlFor="mnt-ast" className="mb-1 block text-xs font-medium">
                  Asset
                </label>
                <select
                  id="mnt-ast"
                  value={taskAssetId}
                  onChange={(e) => setTaskAssetId(e.target.value)}
                  className="field w-full"
                >
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetTag} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="mnt-desc" className="mb-1 block text-xs font-medium">
                  Description
                  <RequiredMark />
                </label>
                <input
                  id="mnt-desc"
                  required
                  value={taskDesc}
                  onChange={(e) => setTaskDesc(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div className="grid gap-3 @xl:grid-cols-2">
                <div>
                  <label htmlFor="mnt-due" className="mb-1 block text-xs font-medium">
                    Due date
                  </label>
                  <input
                    id="mnt-due"
                    type="date"
                    required
                    value={taskDueOn}
                    onChange={(e) => setTaskDueOn(e.target.value)}
                    className="field w-full"
                  />
                </div>
                <div>
                  <label htmlFor="mnt-asn" className="mb-1 block text-xs font-medium">
                    Assignee
                  </label>
                  <select
                    id="mnt-asn"
                    value={taskAssignee}
                    onChange={(e) => setTaskAssignee(e.target.value)}
                    className="field w-full"
                  >
                    <option value="">Unassigned</option>
                    {users
                      .filter((u) => u.role !== "member")
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName} ({u.role})
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              {staff.error ? (
                <p role="alert" className="text-xs text-[var(--color-danger-text)]">
                  {staff.error} The task can still be created unassigned.
                </p>
              ) : null}
              {registry.data?.length === 0 ? (
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Register an equipment asset first to schedule maintenance tasks.
                </p>
              ) : null}
              <Button type="submit" disabled={!taskAssetId || submitting}>
                {submitting ? "Creating…" : "Create task"}
              </Button>
            </form>
          </Card>
        </div>
      ) : null}

      <Card>
        <CardTitle className="mb-3">Equipment registry</CardTitle>
        <ReadSection read={registry} label="equipment">
          {() =>
            displayedAssets.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">No assets match the selected view.</p>
            ) : (
              <div tabIndex={0} role="region" aria-label="Equipment registry table" className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Tag</th>
                      <th>Equipment</th>
                      {showLocation ? <th>Location</th> : null}
                      {showStatus ? <th>Status</th> : null}
                      {showActions ? <th className="text-right">Actions</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {displayedAssets.map((a) => (
                      <tr key={a.id}>
                        <td className={`${cellPad} tabular-nums`}>{a.assetTag}</td>
                        {canManage && editMode.on ? (
                          <td colSpan={showLocation ? 2 : 1} className={`${cellPad} min-w-64`}>
                            <RecordFieldsForm
                              key={a.version}
                              name={`Edit ${a.assetTag}`}
                              className="grid gap-2 @xl:grid-cols-2"
                              fields={[
                                { key: "name", label: "Equipment name", value: a.name, required: true },
                                { key: "location", label: "Location", value: a.location },
                              ]}
                              onSave={async (values) => {
                                try {
                                  await renameAsset(apiFetch, a, values);
                                  await registry.reload();
                                  return null;
                                } catch (err) {
                                  return err instanceof ApiProblemError ? err.message : "Failed to update asset.";
                                }
                              }}
                            />
                          </td>
                        ) : (
                          <>
                            <td className={`${cellPad} font-medium`}>{a.name}</td>
                            {showLocation ? <td className={cellPad}>{a.location || "—"}</td> : null}
                          </>
                        )}
                        {showStatus ? (
                          <td className={cellPad}>
                            <StatusBadge
                              tone={
                                a.status === "in_service"
                                  ? "active"
                                  : a.status === "out_of_service"
                                    ? "danger"
                                    : "neutral"
                              }
                              label={formatStatus(a.status)}
                            />
                          </td>
                        ) : null}
                        {showActions ? (
                          <td className={cellPad}>
                            <div className="flex flex-wrap justify-end gap-2">
                              {a.status !== "out_of_service" ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="dangerOutline"
                                  onClick={() => void handleToggleAssetStatus(a, "out_of_service")}
                                >
                                  Mark out of service
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => void handleToggleAssetStatus(a, "in_service")}
                                >
                                  Return to service
                                </Button>
                              )}
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {displayedAssets.length < matchingAssets.length ? (
                  <div className="flex justify-center pt-3">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setShownAssets(displayedAssets.length + astView.pageSize)}
                    >
                      Show more equipment ({matchingAssets.length - displayedAssets.length} more)
                    </Button>
                  </div>
                ) : null}
              </div>
            )
          }
        </ReadSection>
      </Card>

      <Card>
        <CardTitle className="mb-3">Maintenance tasks</CardTitle>
        <ReadSection read={maintenance} label="maintenance tasks">
          {() =>
            displayedTasks.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">
                No maintenance tasks match the selected view.
              </p>
            ) : (
              <div className="space-y-2">
                {displayedTasks.map((t) => {
                  const canUpdateTask = canManage || (user?.role === "trainer" && t.assigneeUserId === user.id);
                  const asset = assets.find((a) => a.id === t.assetId);
                  const assignee = t.assigneeUserId ? users.find((u) => u.id === t.assigneeUserId) : undefined;
                  return (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--color-border)] p-3"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-medium">{t.description}</p>
                          <StatusBadge
                            tone={t.status === "done" ? "active" : t.overdue ? "danger" : "warning"}
                            label={t.overdue ? "Overdue" : formatStatus(t.status)}
                          />
                        </div>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {asset ? `${asset.assetTag} — ${asset.name} · ` : ""}Due {formatDate(t.dueOn)}
                          {assignee ? ` · ${assignee.displayName}` : t.assigneeUserId ? "" : " · Unassigned"}
                        </p>
                      </div>
                      {canUpdateTask && t.status !== "done" ? (
                        <div className="flex flex-wrap gap-2">
                          {t.status === "open" ? (
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => void handleUpdateTaskStatus(t, "in_progress")}
                            >
                              Start
                            </Button>
                          ) : null}
                          <Button type="button" onClick={() => void handleUpdateTaskStatus(t, "done")}>
                            Mark done
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )
          }
        </ReadSection>
        {moreTasksCanMatch ? <LoadMore read={maintenance} label="Load more tasks" className="mt-3" /> : null}
      </Card>
    </div>
  );
}
