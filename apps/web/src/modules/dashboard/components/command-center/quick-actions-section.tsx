import type React from "react";
import Link from "next/link";
import {
  BarChart3,
  Calendar,
  CreditCard,
  Dumbbell,
  Fingerprint,
  Plus,
  RefreshCw,
  Shield,
  Upload,
  UserPlus,
} from "lucide-react";
import { isDemoMode } from "@/shared/config/mode";
import { ALL_QUICK_ACTIONS, useCustomization } from "@/shared/customization/preferences";
import type { CommandCenterProps } from "./model";

/** Row 4: the quick actions this role may use and has chosen. */
export function QuickActionsSection(props: CommandCenterProps & { isOwnerOrManager: boolean }) {
  const { isOwnerOrManager } = props;
  const demo = isDemoMode();
  const { prefs } = useCustomization();
  const quickActionIconMap = new Map<string, React.ComponentType<{ className?: string }>>([
    ["/attendance", Fingerprint],
    ["/billing", CreditCard],
    ["/plans", RefreshCw],
    ["/classes/new", Calendar],
    ["/trainers", Dumbbell],
    ["/renewals", RefreshCw],
    ["/leads", UserPlus],
    ["/accounts", Shield],
    ["/members/import", Upload],
    ["/reports", BarChart3],
  ]);
  const roleAllowedQuickActions = ALL_QUICK_ACTIONS.filter((a) => {
    if (
      demo &&
      (a.href === "/members/import" || a.href === "/leads" || a.href === "/accounts" || a.href === "/reports")
    ) {
      return false;
    }
    if (!isOwnerOrManager && (a.href === "/accounts" || a.href === "/reports" || a.href === "/members/import")) {
      return false;
    }
    return true;
  });
  const activeQuickActions = roleAllowedQuickActions.filter((a) => prefs.dashboard.quickActionHrefs.includes(a.href));
  return (
    <section aria-label="Quick actions">
      <div className="glass-panel flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--color-border)] px-4 py-3">
        <span className="pr-1 text-xs font-semibold text-[var(--color-text-secondary)]">Quick actions</span>
        {activeQuickActions.length === 0 ? (
          <span className="text-xs text-[var(--color-text-secondary)]">No quick actions enabled.</span>
        ) : (
          activeQuickActions.map((act) => {
            const Icon = quickActionIconMap.get(act.href) ?? Plus;
            return (
              <Link
                key={act.href}
                href={act.href}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-accent-text)]"
              >
                <Icon className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
                <span>{act.label}</span>
              </Link>
            );
          })
        )}
      </div>
    </section>
  );
}
