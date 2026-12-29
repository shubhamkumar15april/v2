"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useApiRead } from "@/shared/api/use-api-read";
import { useSession } from "@/shared/auth/session-context";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { useEditMode } from "@/shared/ui/edit-mode";
import { Notice } from "@/shared/ui/notice";
import { ReadSection } from "@/shared/ui/read-section";
import { getBranchOverview, listManagedBranches } from "../../api/branches";
import { BranchCard } from "../../components/branch-card";
import { BranchComparisonTable, BranchTotals, PeriodPicker } from "../../components/branch-comparison";
import { NewBranchForm } from "../../components/new-branch-form";
import type { ComparisonPeriod } from "../../lib/branch-comparison";
import { BranchesFrame, useBranchesTab } from "./shared";
import { formatDateTime } from "@/shared/lib/format";
import { Toast } from "@/shared/ui/toast";
import { SkeletonCards } from "@/shared/ui/skeleton";

/** Opens a branch's gym desk, switching the session to it first when needed. */
function useOpenDesk() {
  const { switchBranch } = useSession();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async (branchId: string, isCurrent: boolean) => {
    if (isCurrent) return router.push("/overview");
    setBusy(true);
    setError(null);
    try {
      await switchBranch(branchId, "/overview");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not switch branch.");
      setBusy(false);
    }
  };
  return { open, busy, error };
}

function ManageBranches({ editing }: { editing: boolean }) {
  const { refreshBranches, refreshSession } = useSession();
  const desk = useOpenDesk();
  const [saved, setSaved] = useState<string | null>(null);
  const read = useApiRead("managed-branches", listManagedBranches, "Branches could not be loaded.");
  // The shell shows the branch list and the current branch's name, currency and closed state.
  const refresh = async () => {
    await Promise.all([read.reload(), refreshBranches(), refreshSession()]);
  };
  const onSaved = async (message: string) => {
    await refresh();
    setSaved(message);
  };

  return (
    <>
      <Toast onClose={() => setSaved(null)}>{saved}</Toast>
      <Notice tone="error">{desk.error}</Notice>
      <ReadSection
        read={read}
        label="branches"
        placeholder={<SkeletonCards label="branches" cards={2} lines={1} className="" />}
        placeholderClassName="min-h-40"
      >
        {(branches) => {
          const open = branches.filter((branch) => branch.closedAt == null);
          return (
            <div className="space-y-4">
              {branches.map((branch) => (
                <BranchCard
                  key={branch.id}
                  branch={branch}
                  lastOpen={open.length === 1 && open[0]!.id === branch.id}
                  editing={editing}
                  busy={desk.busy}
                  onOpenDesk={() => void desk.open(branch.id, branch.isCurrent)}
                  onSaved={onSaved}
                  onStaffChanged={read.reload}
                />
              ))}
            </div>
          );
        }}
      </ReadSection>
      <NewBranchForm onCreated={onSaved} />
    </>
  );
}

function CompareBranches() {
  const [period, setPeriod] = useState<ComparisonPeriod>("this-month");
  const timeZone = useBranchTimeZone();
  const desk = useOpenDesk();
  const read = useApiRead(
    `branch-overview:${period}`,
    (apiFetch) => getBranchOverview(apiFetch, period),
    "The comparison could not be loaded.",
  );
  return (
    <>
      <PeriodPicker value={period} onChange={setPeriod} />
      <Notice tone="error">{desk.error}</Notice>
      <ReadSection
        read={read}
        label="comparison"
        placeholder={<SkeletonCards label="comparison" cards={1} lines={6} className="" />}
        placeholderClassName="min-h-40"
      >
        {(overview) => (
          <div className="space-y-6">
            {overview.items.length > 1 ? <BranchTotals totals={overview.totals} /> : null}
            <BranchComparisonTable
              items={overview.items}
              totals={overview.totals}
              footnote={
                overview.source === "rollup"
                  ? `Figures for the period come from the daily summaries, up to ${formatDateTime(overview.asOf, timeZone)}.`
                  : `Live figures from ${formatDateTime(overview.generatedAt, timeZone)}.`
              }
              busy={desk.busy}
              onOpen={(item) => void desk.open(item.branchId, item.isCurrent)}
            />
          </div>
        )}
      </ReadSection>
    </>
  );
}

export function ServerBranchesView() {
  const tab = useBranchesTab();
  const mode = useEditMode();
  return (
    <BranchesFrame tab={tab} mode={mode}>
      {tab === "compare" ? <CompareBranches /> : <ManageBranches editing={mode.on} />}
    </BranchesFrame>
  );
}
