"use client";

import React, { useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor } from "@/shared/lib/format";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { PlanVersionEditor } from "../../components/plan-version-editor";

export function DemoPlansView() {
  const { state, createPlan, createPlanVersion, archivePlan } = useDemoStore();
  const { prefs } = useCustomization();
  const planView = prefs.views.plans;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [durationDays, setDurationDays] = useState(30);
  const [priceRupees, setPriceRupees] = useState("3000");
  const [maxFreezeDays, setMaxFreezeDays] = useState(7);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const res = createPlan({
      name,
      description,
      durationDays,
      priceMinor: Math.round(Number(priceRupees) * 100),
      freezeAllowed: maxFreezeDays > 0,
      maxFreezeDays,
    });
    setFeedback(res.ok ? "Plan created with version v1." : (res.error ?? "Failed."));
    if (res.ok) {
      setName("");
      setDescription("");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Membership plans"
        subtitle="Changing a price creates a new plan version; past invoices keep their original price"
        actions={
          <ViewCustomizer
            sectionKey="plans"
            title="Plans"
            columns={[
              { id: "description", label: "Description" },
              { id: "freezeRule", label: "Version & freeze limit" },
            ]}
          />
        }
      />

      {feedback ? (
        <p
          role="status"
          className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-sm text-[var(--color-text-primary)]"
        >
          {feedback}
        </p>
      ) : null}

      {state.plans.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No membership plans created yet.</p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {state.plans.slice(0, planView.pageSize).map((plan) => {
            const current = plan.versions.find((v) => v.id === plan.currentVersionId);
            return (
              <Card
                key={plan.id}
                className={cn(
                  "flex flex-col justify-between",
                  planView.density === "compact" ? "space-y-2 p-4" : "space-y-4",
                )}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle>{plan.name}</CardTitle>
                    <StatusBadge
                      tone={plan.active ? "active" : "neutral"}
                      label={plan.active ? "Active" : "Archived"}
                    />
                  </div>
                  {!planView.hiddenColumns.includes("description") ? (
                    <p className="mt-1 text-xs text-[var(--color-text-secondary)]">{plan.description}</p>
                  ) : null}
                  {current ? (
                    <p className="tabular-nums mt-3 text-lg font-bold">
                      {formatMoneyMinor(current.priceMinor, current.currency)} · {current.durationDays} days
                    </p>
                  ) : null}
                  {!planView.hiddenColumns.includes("freezeRule") ? (
                    <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                      Version v{current?.versionNo} · Max freeze:{" "}
                      {current?.freezeAllowed ? `${current.maxFreezeDays}d` : "None"}
                    </p>
                  ) : null}
                </div>

                {state.activeRole === "owner" && plan.active && current ? (
                  <div className="flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-3">
                    <PlanVersionEditor
                      planName={plan.name}
                      current={current}
                      defaultEffectiveFrom={state.todayGymDay}
                      onSave={async (draft) => {
                        const res = createPlanVersion({ planId: plan.id, ...draft });
                        if (!res.ok) throw new Error(res.error ?? "Failed to create the new version.");
                      }}
                      onSaved={setFeedback}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        archivePlan(plan.id);
                        setFeedback(`Archived ${plan.name}.`);
                      }}
                    >
                      Archive
                    </Button>
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}

      {state.activeRole === "owner" ? (
        <Card>
          <CardTitle>Create new plan</CardTitle>
          <form onSubmit={handleCreate} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div>
              <label
                htmlFor="demo-plan-name"
                className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]"
              >
                Plan name
              </label>
              <input
                id="demo-plan-name"
                aria-label="Plan name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Pro Monthly"
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="demo-plan-desc"
                className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]"
              >
                Plan description
              </label>
              <input
                id="demo-plan-desc"
                aria-label="Plan description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="30-day full access"
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="demo-plan-days"
                className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]"
              >
                Duration days
              </label>
              <input
                id="demo-plan-days"
                aria-label="Duration days"
                type="number"
                min={1}
                value={durationDays}
                onChange={(e) => setDurationDays(Number(e.target.value))}
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="demo-plan-price"
                className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]"
              >
                Price (INR)
              </label>
              <input
                id="demo-plan-price"
                aria-label="Price INR"
                type="number"
                min={0}
                value={priceRupees}
                onChange={(e) => setPriceRupees(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-2">
              <div className="flex-1">
                <label
                  htmlFor="demo-plan-freeze"
                  className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]"
                >
                  Max freeze days
                </label>
                <input
                  id="demo-plan-freeze"
                  aria-label="Max freeze days"
                  type="number"
                  min={0}
                  max={30}
                  value={maxFreezeDays}
                  onChange={(e) => setMaxFreezeDays(Number(e.target.value))}
                  className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <Button type="submit">Create</Button>
            </div>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
