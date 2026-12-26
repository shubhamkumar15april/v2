"use client";

import React, { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useCustomization } from "@/shared/customization/preferences";
import { PageHeader } from "@/shared/layout/page-header";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { formatMoneyMinor } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { MEMBERS_MENU, SecondaryLayout } from "@/shared/navigation";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { RecordFieldsForm } from "@/shared/ui/record-fields-form";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { StatusBadge } from "@/shared/ui/status-badge";
import { monthlyEquivalent, planFigures } from "../lib/plan-figures";
import { NewPlanCard, type NewPlanDraft } from "./new-plan-card";
import { PlanVersionEditor, type PlanVersionBase, type PlanVersionDraft } from "./plan-version-editor";

export interface PlanItem {
  id: string;
  name: string;
  description: string;
  active: boolean;
  /** Changes when the saved name or description does. */
  revision: string | number;
  current: PlanVersionBase | undefined;
}

export interface PlanActions {
  /** Each answers the problem to show, or null once it is saved. */
  create: (draft: NewPlanDraft) => Promise<string | null>;
  rename: (planId: string, values: { name: string; description: string }) => Promise<string | null>;
  archive: (planId: string) => Promise<string | null>;
  /** Rejects with the message to show. */
  addVersion: (planId: string, draft: PlanVersionDraft) => Promise<void>;
}

type PlansLayout = "cards" | "table";
const LAYOUTS = [
  { value: "cards", label: "Cards" },
  { value: "table", label: "Table" },
] as const;

const freezeText = (v: PlanVersionBase) => (v.freezeAllowed ? `${v.maxFreezeDays} days` : "None");

/** Membership plans: the figures, the plans as cards or a table, and the owner's "Create new plan" panel. */
export function PlansWorkspace({
  isOwner,
  currency,
  today,
  actions,
  children,
}: {
  isOwner: boolean;
  currency: string;
  today: string;
  actions: PlanActions;
  /** Decides when the plans show, so the page's frame does not wait for them. */
  children: (show: (plans: PlanItem[]) => React.ReactNode) => React.ReactNode;
}) {
  const editMode = useEditMode();
  const [layout, setLayout] = useState<PlansLayout>("cards");
  const [creating, setCreating] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const editing = isOwner && editMode.on;

  const openPanel = () => {
    setCreating(true);
    // The panel may only be drawn after this click.
    requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({ block: "nearest" });
      panelRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    });
  };

  const show = (plans: PlanItem[]) =>
    plans.length === 0 ? (
      <Card>
        <p className="text-sm text-[var(--color-text-secondary)]">
          {isOwner
            ? "No membership plans created yet. Use the form on this page to create your first plan."
            : "No membership plans created yet. Ask an Owner account to configure branch plans."}
        </p>
      </Card>
    ) : (
      <PlanList
        plans={plans}
        // The table is for reading; plans are changed on their cards.
        layout={editing ? "cards" : layout}
        editing={editing}
        today={today}
        actions={actions}
        onFeedback={setFeedback}
      />
    );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Membership plans"
        subtitle="Changing a price creates a new plan version; past invoices keep their original price"
        actions={
          <>
            <SegmentedControl label="Plan layout" value={layout} options={LAYOUTS} onChange={setLayout} />
            {isOwner ? <EditModeSwitch mode={editMode} /> : null}
            <ViewCustomizer
              sectionKey="plans"
              title="Plans"
              columns={[
                { id: "description", label: "Description" },
                { id: "freezeRule", label: "Version & freeze limit" },
              ]}
            />
            {isOwner ? (
              <Button type="button" onClick={openPanel}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>New plan</span>
              </Button>
            ) : null}
          </>
        }
      />

      <SecondaryLayout menu={MEMBERS_MENU} basePath="/members">
        {feedback ? (
          <p
            role="status"
            className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-sm text-[var(--color-text-primary)]"
          >
            {feedback}
          </p>
        ) : null}
        <div className={cn("grid items-start gap-5", isOwner && creating && "@4xl:grid-cols-[minmax(0,1fr)_20rem]")}>
          <div className="@container min-w-0">{children(show)}</div>
          {isOwner && creating ? (
            <div ref={panelRef} className="scroll-mt-24">
              <NewPlanCard
                currency={currency}
                onClose={() => setCreating(false)}
                onCreate={async (draft) => {
                  setFeedback(null);
                  const problem = await actions.create(draft);
                  if (!problem) setFeedback("Plan created with version v1.");
                  return problem;
                }}
              />
            </div>
          ) : null}
        </div>
      </SecondaryLayout>
    </div>
  );
}

function PlanList({
  plans,
  layout,
  editing,
  today,
  actions,
  onFeedback,
}: {
  plans: PlanItem[];
  layout: PlansLayout;
  editing: boolean;
  today: string;
  actions: PlanActions;
  onFeedback: (message: string) => void;
}) {
  const { getSectionView } = useCustomization();
  const view = getSectionView("plans");
  const shown = plans.slice(0, view.pageSize);
  const figures = planFigures(plans);
  const strip = [
    { label: "Plans on sale", value: String(figures.onSale) },
    {
      label: "Lowest price / 30 days",
      value: figures.lowest ? formatMoneyMinor(figures.lowest.minor, figures.lowest.currency) : "—",
    },
    { label: "Longest plan", value: figures.longestDays === null ? "—" : `${figures.longestDays} days` },
    { label: "Plans that can freeze", value: `${figures.freezable} of ${figures.onSale}` },
  ];

  return (
    <div className="space-y-4">
      <dl className="glass-panel grid grid-cols-2 gap-y-4 rounded-2xl border border-[var(--color-border)] py-4 @2xl:grid-cols-4">
        {strip.map((figure, idx) => (
          <div
            key={figure.label}
            className={cn(
              "min-w-0 px-4",
              idx % 2 === 1 && "border-l border-[var(--color-border)]",
              idx === 2 && "@2xl:border-l @2xl:border-[var(--color-border)]",
            )}
          >
            <dt className="text-[13px] text-[var(--color-text-secondary)]">{figure.label}</dt>
            <dd className="mt-1 text-xl font-semibold tracking-tight tabular-nums">{figure.value}</dd>
          </div>
        ))}
      </dl>

      {layout === "table" ? (
        <PlanTable plans={shown} />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-4">
          {shown.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              editing={editing && plan.active}
              today={today}
              actions={actions}
              onFeedback={onFeedback}
            />
          ))}
        </div>
      )}

      <p className="text-sm text-[var(--color-text-secondary)]">
        {shown.length < plans.length ? `First ${shown.length} of ${plans.length} plans · ` : ""}
        {figures.onSale} active · {plans.length - figures.onSale} archived
      </p>
    </div>
  );
}

function VersionPill({ versionNo }: { versionNo: number }) {
  return (
    <span className="rounded-md border border-[var(--color-border)] px-1.5 py-0.5 text-xs text-[var(--color-text-secondary)] tabular-nums">
      <span className="sr-only">Version </span>v{versionNo}
    </span>
  );
}

function PlanCard({
  plan,
  editing,
  today,
  actions,
  onFeedback,
}: {
  plan: PlanItem;
  editing: boolean;
  today: string;
  actions: PlanActions;
  onFeedback: (message: string) => void;
}) {
  const { getSectionView } = useCustomization();
  const view = getSectionView("plans");
  const [renaming, setRenaming] = useState(false);
  const { current } = plan;
  const perMonth = current ? monthlyEquivalent(current) : null;
  const showRule = !view.hiddenColumns.includes("freezeRule");

  return (
    <Card className={cn("flex flex-col", view.density === "compact" && "p-4")}>
      <div className="flex items-center justify-between gap-2">
        <StatusBadge tone={plan.active ? "active" : "neutral"} label={plan.active ? "Active" : "Archived"} />
        {current && showRule ? <VersionPill versionNo={current.versionNo} /> : null}
      </div>
      <CardTitle className="mt-3">{plan.name}</CardTitle>
      {!view.hiddenColumns.includes("description") && plan.description ? (
        <p className="mt-1 text-[13px] text-[var(--color-text-secondary)]">{plan.description}</p>
      ) : null}
      {current ? (
        <div className="mt-auto pt-3">
          <p className="tabular-nums">
            <span className="text-[22px] font-semibold tracking-tight">
              {formatMoneyMinor(current.priceMinor, current.currency)}
            </span>
            <span className="text-sm whitespace-nowrap text-[var(--color-text-secondary)]">
              {" "}
              / {current.durationDays} days
            </span>
          </p>
          {perMonth !== null ? (
            <p className="text-xs text-[var(--color-text-secondary)] tabular-nums">
              {formatMoneyMinor(perMonth, current.currency)} per 30 days
            </p>
          ) : null}
          {showRule ? (
            <p className="mt-3 border-t border-[var(--color-border)] pt-3 text-[13px]">
              Max freeze: {freezeText(current)}
            </p>
          ) : null}
        </div>
      ) : null}

      {editing && current ? (
        <div className="mt-3 space-y-3">
          {renaming ? (
            <RecordFieldsForm
              key={plan.revision}
              name={`Edit ${plan.name}`}
              fields={[
                { key: "name", label: "Plan name", value: plan.name, required: true },
                { key: "description", label: "Description", value: plan.description, maxLength: 1000 },
              ]}
              saveLabel="Save name"
              onSave={async (values) => {
                const problem = await actions.rename(plan.id, values);
                if (!problem) {
                  onFeedback(`Saved ${values.name}.`);
                  setRenaming(false);
                }
                return problem;
              }}
            />
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              aria-expanded={renaming}
              aria-label={renaming ? `Close editing ${plan.name}` : `Edit ${plan.name}`}
              onClick={() => setRenaming((open) => !open)}
            >
              {renaming ? "Close" : "Edit"}
            </Button>
            <PlanVersionEditor
              planName={plan.name}
              current={current}
              defaultEffectiveFrom={today}
              onSave={(draft) => actions.addVersion(plan.id, draft)}
              onSaved={onFeedback}
            />
            <Button
              type="button"
              variant="ghost"
              onClick={() => void actions.archive(plan.id).then((p) => onFeedback(p ?? `Archived ${plan.name}.`))}
            >
              Archive
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function PlanTable({ plans }: { plans: PlanItem[] }) {
  const head = "whitespace-nowrap";
  const cell = "whitespace-nowrap tabular-nums";
  return (
    <div
      role="region"
      aria-label="Membership plans table"
      tabIndex={0}
      className="glass-panel overflow-x-auto rounded-2xl border border-[var(--color-border)]"
    >
      <table className="data-table data-table-flush">
        <caption className="sr-only">Membership plans</caption>
        <thead>
          <tr>
            {["Plan", "Status", "Version", "Price", "Duration", "Max freeze"].map((title) => (
              <th key={title} scope="col" className={head}>
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {plans.map((plan) => (
            <tr key={plan.id}>
              <th scope="row" className="min-w-40">
                {plan.name}
              </th>
              <td className={cell}>
                <StatusBadge tone={plan.active ? "active" : "neutral"} label={plan.active ? "Active" : "Archived"} />
              </td>
              <td className={cell}>{plan.current ? <VersionPill versionNo={plan.current.versionNo} /> : "—"}</td>
              <td className={cell}>
                {plan.current ? formatMoneyMinor(plan.current.priceMinor, plan.current.currency) : "—"}
              </td>
              <td className={cell}>{plan.current ? `${plan.current.durationDays} days` : "—"}</td>
              <td className={cell}>{plan.current ? freezeText(plan.current) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
