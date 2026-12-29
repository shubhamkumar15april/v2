// The demo's rules for a plan that is due for renewal: those of server/services/renewal-rules.ts, once for every page.
import { addDaysIso } from "@/shared/lib/format";
import type { DemoState } from "./types";

/** The server's default for a branch that has not set its own renewal window; the demo store has no such setting. */
export const DEMO_RENEWAL_WINDOW_DAYS = 14;

type Plans = DemoState["memberships"];

/** Plans nobody cancelled or renewed yet, of people who are still members. */
function renewable(state: DemoState): Plans {
  const renewed = new Set(state.memberships.map((plan) => plan.previousMembershipId));
  const gone = new Set(
    state.members.filter((m) => m.status === "anonymized" || m.status === "inactive").map((m) => m.id),
  );
  return state.memberships.filter(
    (plan) => plan.cancelEffectiveDate === null && !renewed.has(plan.id) && !gone.has(plan.memberId),
  );
}

/** Each member's last plan, if it ends or ended within the window on either side of today. */
export function demoRenewalsDue(state: DemoState, days = DEMO_RENEWAL_WINDOW_DAYS): Plans {
  const [from, to] = [addDaysIso(state.todayGymDay, -days), addDaysIso(state.todayGymDay, days)];
  const counts = (plan: Plans[number]) =>
    (plan.status === "active" || plan.status === "expired") && plan.cancelEffectiveDate === null;
  return renewable(state).filter(
    (plan) =>
      counts(plan) &&
      plan.endDate >= from &&
      plan.endDate <= to &&
      !state.memberships.some(
        (other) =>
          other.memberId === plan.memberId &&
          counts(other) &&
          (other.endDate > plan.endDate || (other.endDate === plan.endDate && other.id < plan.id)),
      ),
  );
}

/** Those of them that still run, today included. */
export function demoEndingSoon(state: DemoState): Plans {
  return demoRenewalsDue(state).filter((plan) => plan.status === "active" && plan.endDate >= state.todayGymDay);
}
