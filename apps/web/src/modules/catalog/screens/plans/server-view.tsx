"use client";

import { useCan } from "@/shared/auth/access";
import React from "react";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useApiRead } from "@/shared/api/use-api-read";
import { ReadSection } from "@/shared/ui/read-section";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { SkeletonCards } from "@/shared/ui/skeleton";
import { addPlanVersion, archivePlan, createPlan, listPlans, renamePlan } from "../../api/plans";
import { PlansWorkspace } from "../../components/plans-workspace";

export function ServerPlansView() {
  const { apiFetch } = useSession();
  const can = useCan();
  const plans = useApiRead("plans", listPlans, "Could not load the membership plans.");
  // Currency and today's date come with the branch list the session already holds, not from a counters read.
  const { currency } = useBranchProfile();
  const gymDay = useBranchToday();

  /** Runs one change, then reads the plans again; answers the problem to show, or null. */
  const change = async (run: () => Promise<void>, fallback: string) => {
    try {
      await run();
    } catch (err) {
      return err instanceof ApiProblemError ? err.message : fallback;
    }
    await plans.reload();
    return null;
  };
  const planOf = (id: string) => {
    const plan = plans.data?.find((p) => p.id === id);
    if (!plan) throw new Error("The plan is no longer listed.");
    return plan;
  };

  return (
    <PlansWorkspace
      canManage={can("plans.manage")}
      currency={currency}
      today={gymDay}
      actions={{
        create: (draft) =>
          change(() => createPlan(apiFetch, { ...draft, currency, effectiveFrom: gymDay }), "Failed to create plan."),
        rename: (id, values) => change(() => renamePlan(apiFetch, planOf(id), values), "The plan was not saved."),
        archive: (id) => change(() => archivePlan(apiFetch, planOf(id)), "Archive failed."),
        addVersion: async (id, draft) => {
          const planCurrency = planOf(id).versions.at(-1)?.currency ?? currency;
          const problem = await change(
            () => addPlanVersion(apiFetch, id, { ...draft, currency: planCurrency }),
            "Failed to create the new version.",
          );
          if (problem) throw new Error(problem);
        },
      }}
    >
      {(show) => (
        <ReadSection
          read={plans}
          label="membership plans"
          placeholder={
            <SkeletonCards label="membership plans" stats={4} className="@xl:grid-cols-2 @4xl:grid-cols-3" />
          }
          placeholderClassName="min-h-40"
        >
          {(items) =>
            show(
              items.map((plan) => ({
                id: plan.id,
                name: plan.name,
                description: plan.description,
                active: plan.active,
                revision: plan.version,
                current: plan.versions.at(-1),
              })),
            )
          }
        </ReadSection>
      )}
    </PlansWorkspace>
  );
}
