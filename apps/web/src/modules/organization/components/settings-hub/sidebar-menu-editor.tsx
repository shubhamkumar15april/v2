import { Pin } from "lucide-react";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { customizableGroups, isEntryHidden, isEntryPinned, withEntry, type NavAudience } from "@/shared/navigation";

/** The sidebar's entries under the headings they have there: which are shown, and which are pinned to the top. */
export function SidebarMenuEditor({ audience }: { audience: NavAudience }) {
  const { prefs, updatePrefs } = useCustomization();
  const { hiddenHrefs, pinnedHrefs } = prefs.nav;
  const groups = customizableGroups(audience);
  const entries = groups.flatMap((group) => group.entries.map(({ entry }) => entry));

  return (
    <div>
      <p className="mb-2 text-sm font-semibold text-[var(--color-text-primary)]">
        Menu entries{" "}
        <span className="font-normal text-[var(--color-text-secondary)]">
          ({entries.filter((entry) => !isEntryHidden(entry, hiddenHrefs)).length} visible,{" "}
          {entries.filter((entry) => isEntryPinned(entry, pinnedHrefs)).length} pinned)
        </span>
      </p>
      <div className="columns-1 gap-4 @2xl:columns-2 @5xl:columns-3">
        {groups.map((group) => (
          <section
            key={group.label}
            aria-label={group.label}
            className="mb-4 break-inside-avoid overflow-hidden rounded-xl border border-[var(--color-border)]"
          >
            <h3 className="border-b border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--color-text-secondary)]">
              {group.label}
            </h3>
            <ul className="divide-y divide-[var(--color-border)]">
              {group.entries.map(({ entry, locked }) => {
                const visible = !isEntryHidden(entry, hiddenHrefs);
                const pinned = isEntryPinned(entry, pinnedHrefs);
                const Icon = entry.icon;
                return (
                  <li key={entry.id} className="flex min-h-11 items-center gap-2 px-3">
                    <label
                      className={cn(
                        "flex min-h-11 min-w-0 flex-1 items-center gap-2.5 text-sm font-medium",
                        locked ? "" : "cursor-pointer",
                        visible ? "text-[var(--color-text-primary)]" : "text-[var(--color-text-secondary)]",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={visible}
                        disabled={locked}
                        onChange={(e) => {
                          if (locked) return;
                          const shown = e.target.checked;
                          updatePrefs((prev) => ({
                            ...prev,
                            nav: {
                              ...prev.nav,
                              hiddenHrefs: withEntry(prev.nav.hiddenHrefs, entry, !shown),
                            },
                          }));
                        }}
                      />
                      <Icon className="size-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                      <span className="min-w-0 py-1.5">
                        <span className="block truncate">{entry.label}</span>
                        {entry.pages.length > 1 ? (
                          <span className="block text-xs font-normal text-[var(--color-text-secondary)]">
                            {entry.pages.map((page) => page.label).join(", ")}
                          </span>
                        ) : null}
                      </span>
                    </label>
                    {locked ? <span className="text-xs text-[var(--color-text-secondary)]">Always shown</span> : null}
                    <button
                      type="button"
                      aria-pressed={pinned}
                      onClick={() =>
                        updatePrefs((prev) => ({
                          ...prev,
                          nav: {
                            ...prev.nav,
                            pinnedHrefs: withEntry(prev.nav.pinnedHrefs, entry, !pinned),
                          },
                        }))
                      }
                      className={cn(
                        "inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--color-accent-text)]",
                        pinned
                          ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                          : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]",
                      )}
                    >
                      <Pin className="size-3.5" aria-hidden="true" />
                      <span>{pinned ? "Pinned" : "Pin"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
