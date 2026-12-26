import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { DemoActionResult } from "./context";
import type { DemoPlan, DemoState } from "../types";

/** Plans and their versions. */
export function useDemoPlans(state: DemoState, setState: Dispatch<SetStateAction<DemoState>>) {
  const createPlan = useCallback(
    (input: {
      name: string;
      description: string;
      durationDays: number;
      priceMinor: number;
      freezeAllowed: boolean;
      maxFreezeDays: number;
    }): DemoActionResult<DemoPlan> => {
      if (!input.name.trim() || input.durationDays <= 0 || input.priceMinor < 0) {
        return { ok: false, error: "Valid plan name, duration, and price are required." };
      }
      const planId = `pl_${Date.now()}`;
      const versionId = `pv_${Date.now()}`;
      const plan: DemoPlan = {
        id: planId,
        branchId: state.branch.id,
        name: input.name.trim(),
        description: input.description.trim(),
        active: true,
        currentVersionId: versionId,
        versions: [
          {
            id: versionId,
            planId,
            versionNo: 1,
            durationDays: input.durationDays,
            priceMinor: input.priceMinor,
            currency: state.branch.currency,
            freezeAllowed: input.freezeAllowed,
            maxFreezeDays: input.maxFreezeDays,
            effectiveFrom: state.todayGymDay,
          },
        ],
      };
      setState((prev) => ({ ...prev, plans: [...prev.plans, plan] }));
      return { ok: true, data: plan };
    },
    [state.branch.id, state.branch.currency, state.todayGymDay, setState],
  );

  const createPlanVersion = useCallback(
    (input: {
      planId: string;
      durationDays: number;
      priceMinor: number;
      freezeAllowed: boolean;
      maxFreezeDays: number;
      effectiveFrom?: string;
    }): DemoActionResult<void> => {
      const plan = state.plans.find((p) => p.id === input.planId);
      if (!plan) return { ok: false, error: "Plan not found." };
      const versionId = `pv_${Date.now()}`;
      setState((prev) => ({
        ...prev,
        plans: prev.plans.map((p) =>
          p.id === input.planId
            ? {
                ...p,
                currentVersionId: versionId,
                versions: [
                  ...p.versions,
                  {
                    id: versionId,
                    planId: p.id,
                    versionNo: p.versions.length + 1,
                    durationDays: input.durationDays,
                    priceMinor: input.priceMinor,
                    currency: prev.branch.currency,
                    freezeAllowed: input.freezeAllowed,
                    maxFreezeDays: input.maxFreezeDays,
                    effectiveFrom: input.effectiveFrom ?? prev.todayGymDay,
                  },
                ],
              }
            : p,
        ),
      }));
      return { ok: true };
    },
    [state.plans, setState],
  );

  const archivePlan = useCallback(
    (planId: string): DemoActionResult<void> => {
      setState((prev) => ({
        ...prev,
        plans: prev.plans.map((p) => (p.id === planId ? { ...p, active: false } : p)),
      }));
      return { ok: true };
    },
    [setState],
  );

  return { createPlan, createPlanVersion, archivePlan };
}
