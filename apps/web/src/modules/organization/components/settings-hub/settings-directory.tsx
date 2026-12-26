import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { SETTINGS_MENU, visibleSections, type NavAudience } from "@/shared/navigation";
import { SECTION_META, type LeafSectionId } from "./model";

/** The Settings home page: a card for each group of sections. */
export function SettingsDirectory({
  navAudience,
  settingsDecorations,
}: {
  navAudience: NavAudience;
  settingsDecorations: Record<string, { description?: string; badge?: string }>;
}) {
  // The hub's cards are the rail's sections (nav-config.ts), less the Overview entry the hub itself is.
  const railItems = visibleSections(SETTINGS_MENU, "/settings", navAudience)
    .filter((section) => section.title !== "Overview")
    .map((section) => ({
      group: section.title,
      items: section.items.map((item) => ({
        id: item.id as LeafSectionId,
        label: item.label,
        description: settingsDecorations[item.id]?.description ?? item.description ?? "",
        badge: settingsDecorations[item.id]?.badge,
        icon: item.icon,
      })),
    }));

  return (
    <div className="space-y-4">
      {railItems.map((group) => (
        <Card key={group.group} className="space-y-3">
          <CardTitle>{group.group}</CardTitle>
          <div className="grid gap-3 @xl:grid-cols-2">
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.id}
                  href={SECTION_META[item.id].href}
                  className="group flex items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 transition-colors hover:border-[var(--color-accent)] hover:bg-[var(--color-bg-subtle)]/50"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--color-text-primary)]">{item.label}</p>
                      <p className="truncate text-xs text-[var(--color-text-secondary)]">{item.description}</p>
                    </div>
                  </div>
                  <ArrowRight
                    className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--color-accent-text)]"
                    aria-hidden="true"
                  />
                </Link>
              );
            })}
          </div>
        </Card>
      ))}
    </div>
  );
}
