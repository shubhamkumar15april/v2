"use client";

import { useCan } from "@/shared/auth/access";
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
import { DemoData } from "@/shared/auth/demo-data";
import { Notice } from "@/shared/ui/notice";
import { FormSheet } from "@/shared/ui/form-sheet";
import { NoMatches } from "@/shared/ui/empty-state";
import { Dumbbell, Plus, Wrench } from "lucide-react";
import { TableRegion } from "@/shared/ui/table-region";
import { ListFooter, useShownRows } from "@/shared/ui/list-footer";
import { FilterBar, FilterCheck } from "@/shared/ui/filter-bar";
import { Toast } from "@/shared/ui/toast";

function AssetsView() {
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

  const [form, setForm] = useState<"asset" | "task" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const editMode = useEditMode();

  const can = useCan();
  const canManage = can("assets.manage");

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
      setForm(null);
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
      setForm(null);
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
  const equipment = useShownRows(matchingAssets, astView.pageSize);
  const displayedAssets = equipment.rows;
  const overdueOnly = viewFilter === "overdue_tasks";
  const displayedTasks = overdueOnly ? tasks.filter((t) => t.overdue && t.status !== "done") : tasks;
  // Overdue tasks sort first, so once another task shows up there are no more of them to load.
  const moreTasksCanMatch = !overdueOnly || displayedTasks.length === tasks.length;

  const showLocation = !astView.hiddenColumns.includes("location");
  const showStatus = !astView.hiddenColumns.includes("status");
  const showActions = canManage && !astView.hiddenColumns.includes("actions");
  const cellPad = astView.density === "compact" ? "py-1.5" : "";

  const openForm = (next: "asset" | "task") => {
    setError(null);
    setForm(next);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Equipment"
        subtitle="Track equipment, its condition and overdue servicing"
        actions={
          <>
            {canManage ? <EditModeSwitch mode={editMode} /> : null}
            {canManage ? (
              <>
                <Button type="button" variant="secondary" onClick={() => openForm("task")}>
                  <Wrench className="h-4 w-4" aria-hidden="true" />
                  Schedule maintenance
                </Button>
                <Button type="button" onClick={() => openForm("asset")}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add equipment
                </Button>
              </>
            ) : null}
          </>
        }
      />

      <Notice tone="error">{form ? null : error}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      <div className="grid items-start gap-6 @7xl:grid-cols-3">
        <Card className="@7xl:col-span-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Equipment registry</CardTitle>
            <FilterBar>
              <FilterCheck
                label="Out of service only"
                checked={viewFilter === "out_of_service"}
                onChange={(on) => setFilterOverride(on ? "out_of_service" : "all")}
              />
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
            </FilterBar>
          </div>
          <ReadSection read={registry} label="equipment" rows={4}>
            {() =>
              displayedAssets.length === 0 ? (
                <NoMatches
                  what="equipment"
                  active={viewFilter === "out_of_service"}
                  onClear={() => setFilterOverride("all")}
                  icon={Dumbbell}
                />
              ) : (
                <TableRegion label="Equipment registry table">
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
                        <tr key={a.id} className="stack-row">
                          <td className={`cell-detail ${cellPad} tabular-nums`}>{a.assetTag}</td>
                          {canManage && editMode.on ? (
                            <td colSpan={showLocation ? 2 : 1} className={`cell-lead ${cellPad} @xl:min-w-64`}>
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
                              <td className={`cell-lead ${cellPad} font-medium`}>{a.name}</td>
                              {showLocation ? <td className={`cell-note ${cellPad}`}>{a.location || "—"}</td> : null}
                            </>
                          )}
                          {showStatus ? (
                            <td className={`cell-figure ${cellPad}`}>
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
                            <td className={`cell-action ${cellPad}`}>
                              <div className="flex flex-wrap justify-end gap-2">
                                {a.status !== "out_of_service" ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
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
                </TableRegion>
              )
            }
          </ReadSection>
          {registry.data ? <ListFooter {...equipment.footer} label="Show more equipment" className="mt-4" /> : null}
        </Card>

        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Maintenance tasks</CardTitle>
            <FilterCheck
              label="Overdue only"
              checked={overdueOnly}
              onChange={(on) => setFilterOverride(on ? "overdue_tasks" : "all")}
            />
          </div>
          <ReadSection read={maintenance} label="maintenance tasks" rows={3}>
            {() =>
              displayedTasks.length === 0 ? (
                <NoMatches
                  what="maintenance tasks"
                  active={overdueOnly}
                  onClear={() => setFilterOverride("all")}
                  icon={Wrench}
                />
              ) : (
                <div className="divide-y divide-[var(--color-border)]">
                  {displayedTasks.map((t) => {
                    const canUpdateTask = canManage || (can("maintenance.update") && t.assigneeUserId === user?.id);
                    const asset = assets.find((a) => a.id === t.assetId);
                    const assignee = t.assigneeUserId ? users.find((u) => u.id === t.assigneeUserId) : undefined;
                    return (
                      <div
                        key={t.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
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
                                size="sm"
                                variant="ghost"
                                onClick={() => void handleUpdateTaskStatus(t, "in_progress")}
                              >
                                Start
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => void handleUpdateTaskStatus(t, "done")}
                            >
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

      <FormSheet
        open={form === "asset"}
        onOpenChange={(open) => setForm(open ? "asset" : null)}
        title="Add equipment"
        error={error}
      >
        <form onSubmit={handleCreateAsset} className="grid gap-3 @sm:grid-cols-2">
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
          <div className="@sm:col-span-2">
            <Button type="submit" className="w-full">
              Add equipment
            </Button>
          </div>
        </form>
      </FormSheet>
      <FormSheet
        open={form === "task"}
        onOpenChange={(open) => setForm(open ? "task" : null)}
        title="Schedule maintenance"
        error={error}
      >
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
          <div className="grid gap-3 @sm:grid-cols-2">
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
          <Button type="submit" className="w-full" disabled={!taskAssetId || submitting}>
            {submitting ? "Scheduling…" : "Schedule maintenance"}
          </Button>
        </form>
      </FormSheet>
    </div>
  );
}

export default function AssetsScreen() {
  return (
    <DemoData>
      <AssetsView />
    </DemoData>
  );
}
