"use client";

import { useCan } from "@/shared/auth/access";
import React from "react";
import { renamePlan } from "@/demo/demo-desk";
import { useDemoStore } from "@/demo/demo-store";
import { PlansWorkspace } from "../../components/plans-workspace";

export function DemoPlansView() {
  const { state, apply, createPlan, createPlanVersion, archivePlan } = useDemoStore();
  const can = useCan();
  const answer = (res: { ok: boolean; error?: string }, fallback: string) =>
    Promise.resolve(res.ok ? null : (res.error ?? fallback));

  return (
    <PlansWorkspace
      canManage={can("plans.manage")}
      currency="INR"
      today={state.todayGymDay}
      actions={{
        create: (draft) => answer(createPlan(draft), "Failed to create plan."),
        rename: (id, values) =>
          answer(
            apply((s) => renamePlan(s, id, values)),
            "The plan was not saved.",
          ),
        archive: (id) => {
          archivePlan(id);
          return Promise.resolve(null);
        },
        addVersion: async (id, draft) => {
          const res = createPlanVersion({ planId: id, ...draft });
          if (!res.ok) throw new Error(res.error ?? "Failed to create the new version.");
        },
      }}
    >
      {(show) =>
        show(
          state.plans.map((plan) => ({
            id: plan.id,
            name: plan.name,
            description: plan.description,
            active: plan.active,
            revision: `${plan.name}/${plan.description}`,
            current: plan.versions.find((v) => v.id === plan.currentVersionId),
          })),
        )
      }
    </PlansWorkspace>
  );
}
