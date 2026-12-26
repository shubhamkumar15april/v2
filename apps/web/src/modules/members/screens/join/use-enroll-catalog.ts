"use client";

import { useApiRead } from "@/shared/api/use-api-read";
import type { ScreenRead } from "@/shared/api/use-screen-read";
import { isDemoMode } from "@/shared/config/mode";
import { useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { useDemoStore } from "@/demo/demo-store";
import { listPlanPage, listPlans, listTrainerPage, listTrainers } from "@/modules/catalog";
import type { EnrollWorkspace } from "../../api/members";
import type { PlanOption } from "./enroll-pay-model";

/** Plans, trainers and the gym day the Plan step offers (demo store, or the page's opening request). */
export function useEnrollCatalog(screen: ScreenRead<EnrollWorkspace>) {
  const demo = isDemoMode();
  const { state } = useDemoStore();
  const gymDay = useBranchToday();
  const { data: server, error } = useApiRead(
    "enroll/catalog",
    async (api) => {
      const [plans, trainers] = await Promise.all([
        listPlans(api, screen.pages("plans", listPlanPage, { main: true })),
        listTrainers(api, screen.pages("trainers", listTrainerPage)),
      ]);
      return {
        plans: plans.filter((p) => p.active && p.versions.length > 0),
        trainers: trainers.filter((t) => t.status === "active"),
      };
    },
    "Could not load the plans.",
  );
  const failed = error !== null;

  if (demo) {
    const plans: PlanOption[] = state.plans
      .filter((p) => p.active)
      .flatMap((p) => {
        const v = p.versions.find((ver) => ver.id === p.currentVersionId);
        return v
          ? [
              {
                planName: p.name,
                versionId: v.id,
                durationDays: v.durationDays,
                priceMinor: v.priceMinor,
                currency: v.currency,
              },
            ]
          : [];
      });
    const trainers = state.trainers.filter((t) => t.status === "active").map((t) => ({ id: t.id, name: t.name }));
    return { loaded: true, failed: false, plans, trainers, gymDay: state.todayGymDay, currency: state.branch.currency };
  }
  const plans: PlanOption[] = (server?.plans ?? []).flatMap((p) => {
    const v = p.versions.at(-1);
    return v
      ? [
          {
            planName: p.name,
            versionId: v.id,
            durationDays: v.durationDays,
            priceMinor: v.priceMinor,
            currency: v.currency,
          },
        ]
      : [];
  });
  return {
    loaded: Boolean(server) || failed,
    failed,
    plans,
    trainers: (server?.trainers ?? []).map((t) => ({ id: t.id, name: t.name })),
    gymDay,
    currency: plans[0]?.currency ?? "INR",
  };
}
