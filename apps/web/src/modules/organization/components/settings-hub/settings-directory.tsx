import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { SETTINGS_MENU, visibleSections, type NavAudience } from "@/shared/navigation";
import { SECTION_META, type LeafSectionId } from "./model";

/** The Settings home page: a titled list for each group of sections. */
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
    <div className="gap-6 @4xl:columns-2 @7xl:columns-3">
      {railItems.map((group) => (
        <section key={group.group} className="mb-6 break-inside-avoid space-y-2.5">
          <CardTitle className="px-1">{group.group}</CardTitle>
          <Card className="divide-y divide-[var(--color-border)] overflow-hidden p-0">
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.id}
                  href={SECTION_META[item.id].href}
                  className="group flex min-w-0 items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--color-bg-subtle)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent-text)] @xl:px-5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--color-text-primary)]">{item.label}</p>
                      <p className="text-[13px] text-[var(--color-text-secondary)]">{item.description}</p>
                    </div>
                  </div>
                  <ArrowRight
                    className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--color-accent-text)]"
                    aria-hidden="true"
                  />
                </Link>
              );
            })}
          </Card>
        </section>
      ))}
    </div>
  );
}
