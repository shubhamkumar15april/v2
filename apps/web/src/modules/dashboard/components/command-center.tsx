"use client";

import React, { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { isDemoMode } from "@/shared/config/mode";
import { useDemoStore } from "@/demo/demo-store";
import { useSession } from "@/shared/auth/session-context";
import { useCustomization, type DashboardSectionId } from "@/shared/customization/preferences";
import { useOwnerAlerts } from "@/shared/layout/use-owner-alerts";
import { attentionLines } from "@/shared/api/attention";
import { formatMoneyMinor } from "@/shared/lib/format";
import { AttentionCard } from "./command-center/attention-card";
import { ActivitySection } from "./command-center/activity-section";
import { CustomizeDialog } from "./command-center/customize-dialog";
import { FrontDeskSection } from "./command-center/front-desk-section";
import { KpiSection } from "./command-center/kpi-section";
import type { CommandCenterProps, TrendRange } from "./command-center/model";
import { QuickActionsSection } from "./command-center/quick-actions-section";
import { ScheduleSection } from "./command-center/schedule-section";
import { TrendAndAttentionSection } from "./command-center/trend-and-attention-section";

export type {
  TrendRange,
  CheckInPoint,
  ScheduleItem,
  WeeklyAttendanceDay,
  ActivityFeedItem,
  OnboardingChecklistState,
  QuickCheckInMemberMatch,
  CommandCenterProps,
} from "./command-center/model";

/** Holds the place of a section whose figures are still on their way. */
function SectionPlaceholder({ label, className = "" }: { label: string; className?: string }) {
  return (
    <div
      role="status"
      aria-label={`Loading ${label}`}
      className={`h-56 animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] ${className}`}
    />
  );
}

export function CommandCenterView(props: CommandCenterProps) {
  const [range, setRange] = useState<TrendRange>("30D");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [checkInBusyId, setCheckInBusyId] = useState<string | null>(null);
  const [checkInStatus, setCheckInStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [deskSavedMsg, setDeskSavedMsg] = useState<string | null>(null);
  const [deskSavedErr, setDeskSavedErr] = useState<string | null>(null);

  const demo = isDemoMode();
  const { state: demoState } = useDemoStore();
  const { user } = useSession();
  const role = demo ? demoState.activeRole : (user?.role ?? null);
  const isOwnerOrManager = role === "owner" || role === "manager";
  const { prefs } = useCustomization();
  const ownerAlerts = useOwnerAlerts();
  // The same list as the bell's (app-shell.tsx), so the two never disagree.
  const attention = [
    ...attentionLines({
      ownerLines: ownerAlerts.alerts ? ownerAlerts.lines : null,
      showsDues: !ownerAlerts.enabled || prefs.alerts.dues,
      desk: props.desk && { ...props.desk, overdueMaintenance: isOwnerOrManager ? props.desk.overdueMaintenance : 0 },
      formatMoney: formatMoneyMinor,
    }),
    ...props.deskAttention,
  ];
  const formattedDate = /^\d{4}-\d{2}-\d{2}$/.test(props.dateLabel)
    ? new Date(`${props.dateLabel}T00:00:00Z`).toLocaleDateString("en-IN", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "UTC",
      })
    : props.dateLabel;

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="Gym desk"
        subtitle={[
          formattedDate,
          props.branchName,
          ...(props.totalBranches && props.totalBranches > 1 ? [`${props.totalBranches} branches`] : []),
        ].join(" · ")}
        actions={
          <Button
            type="button"
            variant="secondary"
            allowOffline
            onClick={() => {
              setDeskSavedMsg(null);
              setDeskSavedErr(null);
              setCustomizeOpen(true);
            }}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>Customize desk</span>
          </Button>
        }
      />

      {props.loading && !props.error ? (
        <div role="status" className="space-y-4" aria-busy="true" aria-label="Loading Gym Desk metrics">
          <div className="grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-[108px] animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4"
              />
            ))}
          </div>
          <div className="grid gap-6 @4xl:grid-cols-12">
            <div className="h-56 animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] @4xl:col-span-7" />
            <div className="h-56 animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] @4xl:col-span-5" />
          </div>
        </div>
      ) : (
        (() => {
          const waitingFor = props.waitingFor ?? { figures: false, classes: false, activity: false };
          const needsAttention = (
            <AttentionCard
              lines={attention}
              ownerAlerts={ownerAlerts}
              deskFailed={props.desk === null}
              waitingForDesk={waitingFor.classes}
            />
          );
          const sectionNodes: Record<DashboardSectionId, React.ReactNode> = {
            kpis: <KpiSection {...props} isOwnerOrManager={isOwnerOrManager} />,
            frontDesk: (
              <FrontDeskSection
                {...props}
                role={role}
                isOwnerOrManager={isOwnerOrManager}
                checkInBusyId={checkInBusyId}
                setCheckInBusyId={setCheckInBusyId}
                checkInStatus={checkInStatus}
                setCheckInStatus={setCheckInStatus}
              />
            ),
            revenueAndAttention: waitingFor.figures ? (
              <div className="grid min-w-0 gap-6 @4xl:grid-cols-3">
                <SectionPlaceholder label="check-in trend" className="@4xl:col-span-2" />
                {needsAttention}
              </div>
            ) : (
              <TrendAndAttentionSection
                {...props}
                range={range}
                setRange={setRange}
                hoverIdx={hoverIdx}
                setHoverIdx={setHoverIdx}
                attention={needsAttention}
              />
            ),
            scheduleAndAttendance:
              waitingFor.figures || waitingFor.classes ? (
                <SectionPlaceholder label="attendance and classes" />
              ) : (
                <ScheduleSection {...props} />
              ),
            quickActions: <QuickActionsSection {...props} isOwnerOrManager={isOwnerOrManager} />,
            activity: waitingFor.activity ? (
              <SectionPlaceholder label="recent activity" />
            ) : (
              <ActivitySection {...props} />
            ),
          };

          const visibleOrder = prefs.dashboard.sectionOrder.filter(
            (id) => !prefs.dashboard.hiddenSections.includes(id),
          );

          return visibleOrder.length === 0 ? (
            <Card className="py-8 text-center text-sm text-[var(--color-text-secondary)]">
              All gym desk sections are hidden. Click <strong>Customize desk</strong> above to show sections again.
            </Card>
          ) : (
            <>
              {visibleOrder.map((id) => (
                <React.Fragment key={id}>{sectionNodes[id]}</React.Fragment>
              ))}
            </>
          );
        })()
      )}

      {props.error ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
          {props.error}
        </p>
      ) : null}

      <CustomizeDialog
        customizeOpen={customizeOpen}
        setCustomizeOpen={setCustomizeOpen}
        deskSavedMsg={deskSavedMsg}
        setDeskSavedMsg={setDeskSavedMsg}
        deskSavedErr={deskSavedErr}
        setDeskSavedErr={setDeskSavedErr}
      />
    </div>
  );
}
