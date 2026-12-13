"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";

interface ServerPlanItem {
  id: string;
  name: string;
  description: string;
  active: boolean;
  versions: {
    id: string;
    versionNo: number;
    durationDays: number;
    priceMinor: number;
    currency: string;
    freezeAllowed: boolean;
    maxFreezeDays: number;
    effectiveFrom: string;
  }[];
}

function ServerPlansView() {
  const { user, authenticated, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const planView = getSectionView("plans");
  const [plans, setPlans] = useState<ServerPlanItem[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [durationDays, setDurationDays] = useState(30);
  const [priceRupees, setPriceRupees] = useState("3000");
  const [maxFreezeDays, setMaxFreezeDays] = useState(7);
  const [currency, setCurrency] = useState("INR");
  const [gymDay, setGymDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadPlans = useCallback(async () => {
    try {
      const [{ data }, { data: ov }] = await Promise.all([
        apiFetch<{ items: ServerPlanItem[] }>("/api/v1/plans"),
        apiFetch<{ currency: string; gymDay: string }>("/api/v1/overview"),
      ]);
      setPlans(data.items);
      setCurrency(ov.currency);
      setGymDay(ov.gymDay);
    } catch {
      // ignore
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<{ items: ServerPlanItem[] }>("/api/v1/plans"),
      apiFetch<{ currency: string; gymDay: string }>("/api/v1/overview"),
    ])
      .then(([{ data }, { data: ov }]) => {
        if (!active) return;
        setPlans(data.items);
        setCurrency(ov.currency);
        setGymDay(ov.gymDay);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch("/api/v1/plans", {
        method: "POST",
        body: {
          name: name.trim(),
          description: description.trim(),
          durationDays,
          priceMinor: Math.round(Number(priceRupees) * 100),
          currency,
          freezeAllowed: maxFreezeDays > 0,
          maxFreezeDays,
          effectiveFrom: gymDay,
        },
      });
      setName("");
      setDescription("");
      setFeedback("Plan created with version v1.");
      await loadPlans();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Failed to create plan.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Membership Plans"
        subtitle="Price changes create new immutable plan versions without altering past invoices"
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
        <p role="status" className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-sm text-[var(--color-text-primary)]">
          {feedback}
        </p>
      ) : null}

      {plans.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">
            {user?.role === "owner"
              ? "No membership plans created yet. Use the form below to create your first plan."
              : "No membership plans created yet. Ask an Owner account to configure branch plans."}
          </p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {plans.slice(0, planView.pageSize).map((plan) => {
          const current = plan.versions[plan.versions.length - 1];
          return (
            <Card key={plan.id} className={cn("flex flex-col justify-between", planView.density === "compact" ? "space-y-2 p-4" : "space-y-4")}>
              <div>
                <div className="flex items-start justify-between gap-2">
                  <CardTitle>{plan.name}</CardTitle>
                  <StatusBadge tone={plan.active ? "active" : "neutral"} label={plan.active ? "Active" : "Archived"} />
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
                    Version v{current?.versionNo} · Max freeze: {current?.freezeAllowed ? `${current.maxFreezeDays}d` : "None"}
                  </p>
                ) : null}
              </div>

              {user?.role === "owner" && plan.active && current ? (
                <div className="flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-3">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      void apiFetch(`/api/v1/plans/${plan.id}/versions`, {
                        method: "POST",
                        body: {
                          durationDays: current.durationDays,
                          priceMinor: current.priceMinor + 10000,
                          currency: current.currency,
                          freezeAllowed: current.freezeAllowed,
                          maxFreezeDays: current.maxFreezeDays,
                          effectiveFrom: gymDay,
                        },
                      })
                        .then(async () => {
                          setFeedback(`Created immutable v${current.versionNo + 1} for ${plan.name}.`);
                          await loadPlans();
                        })
                        .catch((err) => setFeedback(err instanceof ApiProblemError ? err.message : "Failed."));
                    }}
                  >
                    +100 {current.currency} new version
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      void apiFetch(`/api/v1/plans/${plan.id}/archive`, { method: "POST" })
                        .then(async () => {
                          setFeedback(`Archived ${plan.name}.`);
                          await loadPlans();
                        })
                        .catch((err) => setFeedback(err instanceof ApiProblemError ? err.message : "Archive failed."));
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

      {user?.role === "owner" ? (
        <Card>
          <CardTitle>Create new plan</CardTitle>
          <form onSubmit={handleCreate} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div>
              <label htmlFor="plan-name" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Plan name
              </label>
              <input
                id="plan-name"
                aria-label="Plan name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Pro Monthly"
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="plan-desc" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Plan description
              </label>
              <input
                id="plan-desc"
                aria-label="Plan description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="30-day full access"
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="plan-days" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Duration days
              </label>
              <input
                id="plan-days"
                aria-label="Duration days"
                type="number"
                min={1}
                value={durationDays}
                onChange={(e) => setDurationDays(Number(e.target.value))}
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="plan-price" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Price ({currency})
              </label>
              <input
                id="plan-price"
                aria-label={`Price ${currency}`}
                type="number"
                min={0}
                value={priceRupees}
                onChange={(e) => setPriceRupees(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-2">
              <div className="flex-1">
                <label htmlFor="plan-freeze" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                  Max freeze days
                </label>
                <input
                  id="plan-freeze"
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

function DemoPlansView() {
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
    setFeedback(res.ok ? "Plan created with version v1." : res.error ?? "Failed.");
    if (res.ok) {
      setName("");
      setDescription("");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Membership Plans"
        subtitle="Price changes create new immutable plan versions without altering past invoices"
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
        <p role="status" className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-sm text-[var(--color-text-primary)]">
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
            <Card key={plan.id} className={cn("flex flex-col justify-between", planView.density === "compact" ? "space-y-2 p-4" : "space-y-4")}>
              <div>
                <div className="flex items-start justify-between gap-2">
                  <CardTitle>{plan.name}</CardTitle>
                  <StatusBadge tone={plan.active ? "active" : "neutral"} label={plan.active ? "Active" : "Archived"} />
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
                    Version v{current?.versionNo} · Max freeze: {current?.freezeAllowed ? `${current.maxFreezeDays}d` : "None"}
                  </p>
                ) : null}
              </div>

              {state.activeRole === "owner" && plan.active && current ? (
                <div className="flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-3">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      createPlanVersion({
                        planId: plan.id,
                        durationDays: current.durationDays,
                        priceMinor: current.priceMinor + 10000,
                        freezeAllowed: current.freezeAllowed,
                        maxFreezeDays: current.maxFreezeDays,
                      });
                      setFeedback(`Created immutable v${plan.versions.length + 1} for ${plan.name}.`);
                    }}
                  >
                    +₹100 new version
                  </Button>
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
              <label htmlFor="demo-plan-name" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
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
              <label htmlFor="demo-plan-desc" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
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
              <label htmlFor="demo-plan-days" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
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
              <label htmlFor="demo-plan-price" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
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
                <label htmlFor="demo-plan-freeze" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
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

export default function PlansPage() {
  return isDemoMode() ? <DemoPlansView /> : <ServerPlansView />;
}
