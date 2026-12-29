"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useDemoStore } from "@/demo/demo-store";
import { Card, CardTitle } from "@/shared/ui/card";
import { useEditMode } from "@/shared/ui/edit-mode";
import { StatusBadge } from "@/shared/ui/status-badge";
import { DemoBranchInvoiceProfileForm } from "../../components/branch-invoice-profile-fields";
import { BranchComparisonTable, PeriodPicker } from "../../components/branch-comparison";
import { demoOverviewItem, type ComparisonPeriod } from "../../lib/branch-comparison";
import { BranchesFrame, useBranchesTab } from "./shared";

/** The demo has one branch: its invoice details can be edited and it is the comparison's only row. */
export function DemoBranchesView() {
  const tab = useBranchesTab();
  const router = useRouter();
  const { state } = useDemoStore();
  const mode = useEditMode();
  const owner = useCan()("branches.compare");
  const [period, setPeriod] = useState<ComparisonPeriod>("this-month");
  return (
    <BranchesFrame tab={tab} mode={owner ? mode : undefined}>
      {tab === "compare" ? (
        <>
          <PeriodPicker value={period} onChange={setPeriod} />
          <BranchComparisonTable
            items={[demoOverviewItem(state, period)]}
            footnote="Figures from the demo's one branch, which records no expenses."
            onOpen={() => router.push("/overview")}
          />
        </>
      ) : (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>{state.branch.name}</CardTitle>
            <StatusBadge tone="active" label="You are here" />
          </div>
          <p className="text-xs text-[var(--color-text-secondary)]">
            {state.branch.currency} · {state.branch.timeZone}
          </p>
          <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
            The demo has one branch. Adding, closing and staffing branches, and their change history, run in Server
            Mode.
          </p>
          <DemoBranchInvoiceProfileForm canEdit={owner} editing={mode.on} />
        </Card>
      )}
    </BranchesFrame>
  );
}
