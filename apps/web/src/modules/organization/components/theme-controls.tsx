"use client";

import React, { useState, useSyncExternalStore } from "react";
import { Check, CircleHelp, LayoutGrid, Monitor, Moon, RotateCcw, Sun, Users } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { StatusBadge } from "@/shared/ui/status-badge";
import {
  ACCENT_PRESET_TOKENS,
  resolveThemeOverrides,
  useCustomization,
  type AccentPreset,
} from "@/shared/customization/preferences";
import {
  colorContrast,
  createDefaultThemeAppearance,
  defaultThemeColor,
  DEFAULT_GLASS_TRANSPARENCY,
  type ResolvedForgeTheme,
  type ThemeAppearance,
  type ThemeColor,
} from "@/shared/theme/appearance";
import { useTheme, type ForgeThemeMode } from "@/shared/theme/theme-context";
import { cn } from "@/shared/lib/utils";
import { ThemeColorGroups } from "./theme-color-groups";

const REDUCED_TRANSPARENCY = "(prefers-reduced-transparency: reduce)";

function subscribeTransparency(onChange: () => void) {
  const media = window.matchMedia(REDUCED_TRANSPARENCY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function readReducedTransparency() {
  return window.matchMedia(REDUCED_TRANSPARENCY).matches;
}

const blockTitle = "mb-2 text-sm font-semibold";

const MODES: readonly {
  value: ForgeThemeMode;
  label: string;
  icon: typeof Sun;
  sketch: readonly ResolvedForgeTheme[];
}[] = [
  { value: "light", label: "Studio Light", icon: Sun, sketch: ["light"] },
  { value: "dark", label: "Obsidian Dark", icon: Moon, sketch: ["dark"] },
  { value: "system", label: "System Preference", icon: Monitor, sketch: ["light", "dark"] },
];

/** A card's title, one line about it, and what sits at its right. */
export function CardHeading({
  title,
  text,
  status,
  children,
}: {
  title: string;
  text: string;
  status?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>{title}</CardTitle>
          {status}
        </div>
        <p className="mt-1 text-sm text-[var(--color-text-secondary)]">{text}</p>
      </div>
      {children}
    </div>
  );
}

/** The app in miniature, in a mode's own colours; "system" shows half of each. */
function ModeSketch({ modes, preset }: { modes: readonly ResolvedForgeTheme[]; preset: AccentPreset }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-16 overflow-hidden rounded-lg border border-[var(--color-border)] @3xl:h-20"
    >
      {modes.map((mode) => {
        const color = (key: ThemeColor) => ACCENT_PRESET_TOKENS[preset][mode][key] ?? defaultThemeColor(key, mode);
        return (
          <span key={mode} className="flex min-w-0 flex-1" style={{ backgroundColor: color("bg-canvas") }}>
            <span
              className="w-1/4 border-r"
              style={{ backgroundColor: color("bg-sidebar"), borderColor: color("border") }}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-1.5 p-2">
              <span className="h-1.5 w-1/2 rounded-full" style={{ backgroundColor: color("text-primary") }} />
              <span
                className="flex flex-1 items-end rounded border p-1"
                style={{ backgroundColor: color("bg-surface"), borderColor: color("border") }}
              >
                <span className="h-2 w-2/5 rounded-sm" style={{ backgroundColor: color("accent") }} />
              </span>
            </span>
          </span>
        );
      })}
    </span>
  );
}

function ThemePreview() {
  return (
    <figure aria-hidden="true" className="min-w-0">
      <figcaption className={blockTitle}>Live preview</figcaption>
      <div className="grid min-h-36 grid-cols-[42px_minmax(0,1fr)] overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-canvas)] [background-image:var(--glass-backdrop)]">
        <div className="glass-navigation flex flex-col items-center gap-3 border-r border-[var(--color-border)] py-3 text-[var(--color-text-secondary)]">
          <span className="grid size-7 place-items-center rounded-lg bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
            <LayoutGrid className="size-3.5" />
          </span>
          <Users className="size-3.5" />
          <CircleHelp className="size-3.5" />
        </div>
        <div className="p-3">
          <div className="glass-panel space-y-2 rounded-xl border border-[var(--color-border)] p-3">
            <p className="font-display text-sm font-bold">Gym Desk</p>
            <p className="text-xs text-[var(--color-text-secondary)]">Front desk check-in</p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="rounded-md bg-[var(--color-accent)] px-2.5 py-1 text-xs font-semibold text-[var(--color-accent-ink)]">
                Check in
              </span>
              <StatusBadge tone="active" label="Active" />
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}

function blendHex(foregroundHex: string, backgroundHex: string, alpha: number): string {
  const ratio = Math.min(1, Math.max(0, alpha));
  const channels = [1, 3, 5].map((offset) => {
    const fg = Number.parseInt(foregroundHex.slice(offset, offset + 2), 16);
    const bg = Number.parseInt(backgroundHex.slice(offset, offset + 2), 16);
    return Math.round(fg * ratio + bg * (1 - ratio))
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("").toUpperCase()}`;
}

/** Color mode, accent, transparency and single colors. `status` sits beside the title (whose settings these are). */
export function ThemeControls({ status }: { status?: React.ReactNode }) {
  const { mode, resolved, setMode } = useTheme();
  const { prefs, updatePrefs } = useCustomization();
  const [resetEpoch, setResetEpoch] = useState(0);
  const appearance = prefs.theme[resolved];
  const prefersSolid = useSyncExternalStore(subscribeTransparency, readReducedTransparency, () => false);
  const transparency = appearance.transparency ?? (prefersSolid ? 0 : DEFAULT_GLASS_TRANSPARENCY);
  const overrides = resolveThemeOverrides(prefs.accentPreset, resolved, appearance.colors);
  const getColor = (key: ThemeColor) => overrides[key] ?? defaultThemeColor(key, resolved);
  const canReset = Object.keys(appearance.colors).length > 0 || appearance.transparency !== undefined;
  const surfaceAlpha = 1 - (transparency / 100) * 0.67;
  const sidebarAlpha = 1 - (transparency / 100) * 0.55;
  const surfaceOverPrimary = blendHex(getColor("bg-surface"), getColor("backdrop-primary"), surfaceAlpha);
  const surfaceOverSecondary = blendHex(getColor("bg-surface"), getColor("backdrop-secondary"), surfaceAlpha);
  const surfaceOverCanvas = blendHex(getColor("bg-surface"), getColor("bg-canvas"), surfaceAlpha);
  const sidebarOverPrimary = blendHex(getColor("bg-sidebar"), getColor("backdrop-primary"), sidebarAlpha);
  const contrastPairs: [string, string][] = [
    [getColor("text-primary"), surfaceOverCanvas],
    [getColor("text-primary"), surfaceOverPrimary],
    [getColor("text-primary"), surfaceOverSecondary],
    [getColor("text-primary"), getColor("bg-canvas")],
    [getColor("text-primary"), sidebarOverPrimary],
    [getColor("text-secondary"), surfaceOverCanvas],
    [getColor("text-secondary"), surfaceOverPrimary],
    [getColor("text-secondary"), surfaceOverSecondary],
    [getColor("text-secondary"), getColor("bg-subtle")],
    [getColor("accent-text"), surfaceOverCanvas],
    [getColor("accent-text"), getColor("bg-subtle")],
    [getColor("accent-ink"), getColor("accent")],
    [getColor("danger-ink"), getColor("danger-solid")],
    [getColor("success-text"), getColor("success-bg")],
    [getColor("warning-text"), getColor("warning-bg")],
    [getColor("danger-text"), getColor("danger-bg")],
    [getColor("info-text"), getColor("info-bg")],
  ];
  const lowContrast = canReset && contrastPairs.some(([text, background]) => colorContrast(text, background) < 4.5);

  const updateAppearance = (update: (current: ThemeAppearance) => ThemeAppearance) =>
    updatePrefs((prev) => ({
      ...prev,
      theme: { ...prev.theme, [resolved]: update(prev.theme[resolved]) },
    }));

  return (
    <>
      <Card className="space-y-6">
        <CardHeading
          title="Theme"
          text="Changes apply at once. Light and dark keep their own transparency and colors."
          status={status}
        />

        <fieldset>
          <legend className={blockTitle}>Color mode</legend>
          <div className="grid grid-cols-3 gap-2 @xl:gap-3">
            {MODES.map((option) => (
              <label
                key={option.value}
                className={cn(
                  "relative cursor-pointer rounded-xl border p-2.5 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-[var(--color-accent-text)]",
                  mode === option.value
                    ? "border-[var(--color-accent-text)] bg-[var(--color-accent-soft)]"
                    : "border-[var(--color-border)] hover:border-[var(--color-border-strong)]",
                )}
              >
                <input
                  type="radio"
                  name="color-mode"
                  value={option.value}
                  checked={mode === option.value}
                  onChange={() => setMode(option.value)}
                  className="sr-only"
                />
                <ModeSketch modes={option.sketch} preset={prefs.accentPreset} />
                <span className="mt-2 flex items-center gap-2 text-sm font-medium text-[var(--color-text-primary)]">
                  <option.icon
                    className="hidden size-4 @xl:block text-[var(--color-text-secondary)]"
                    aria-hidden="true"
                  />
                  <span className="flex-1">{option.label}</span>
                  {mode === option.value ? (
                    <Check className="size-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                  ) : null}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-6 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
          <div className="min-w-0 space-y-6">
            <div>
              <p className={blockTitle}>Accent color</p>
              <div className="grid gap-2 @md:grid-cols-2">
                {(Object.keys(ACCENT_PRESET_TOKENS) as AccentPreset[]).map((key) => {
                  const preset = ACCENT_PRESET_TOKENS[key];
                  const active = prefs.accentPreset === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updatePrefs((prev) => ({ ...prev, accentPreset: key }))}
                      className={cn(
                        "flex min-h-11 items-center gap-2.5 rounded-xl border px-3 text-left text-sm font-medium text-[var(--color-text-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent-text)]",
                        active
                          ? "border-[var(--color-accent-text)] bg-[var(--color-accent-soft)]"
                          : "border-[var(--color-border)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)]",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className="size-5 shrink-0 rounded-full"
                        style={{ backgroundColor: preset.swatch }}
                      />
                      <span className="min-w-0 flex-1 wrap-anywhere">{preset.label}</span>
                      {active ? (
                        <Check className="size-4 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-xs text-[var(--color-text-secondary)]">
                Used in both modes. A custom color below takes priority.
              </p>
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 text-sm font-semibold">
                <label htmlFor="glass-transparency">Glass transparency</label>
                <span className="tabular-nums" aria-hidden="true">
                  {transparency}%
                </span>
              </div>
              <input
                id="glass-transparency"
                type="range"
                min={0}
                max={100}
                value={transparency}
                aria-valuetext={`${transparency}%`}
                aria-describedby={prefersSolid ? "glass-system-preference" : undefined}
                onChange={(event) => {
                  const transparency = event.currentTarget.valueAsNumber;
                  updateAppearance((current) => ({ ...current, transparency }));
                }}
                className="my-1 h-6 w-full cursor-pointer accent-[var(--color-accent-text)]"
              />
              <div aria-hidden="true" className="flex justify-between text-xs text-[var(--color-text-secondary)]">
                <span>Solid</span>
                <span>More transparent</span>
              </div>
              {prefersSolid ? (
                <p id="glass-system-preference" className="mt-1 text-xs text-[var(--color-text-secondary)]">
                  Your system defaults to solid surfaces. Use the slider to choose a Forge setting.
                </p>
              ) : null}
            </div>
          </div>
          <ThemePreview />
        </div>
      </Card>

      <Card className="space-y-4">
        <CardHeading
          title={resolved === "dark" ? "Dark mode colors" : "Light mode colors"}
          text="Optional. Choose a group to change single colors; the other mode is not touched."
        >
          <button
            type="button"
            disabled={!canReset}
            onClick={() => {
              setResetEpoch((n) => n + 1);
              updateAppearance(() => createDefaultThemeAppearance()[resolved]);
            }}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            Reset {resolved} customizations
          </button>
        </CardHeading>
        {lowContrast ? (
          <p
            role="status"
            className="rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-xs text-[var(--color-warning-text)]"
          >
            Some text and background combinations may be difficult to read.
          </p>
        ) : null}
        <ThemeColorGroups
          mode={resolved}
          custom={appearance.colors}
          getColor={getColor}
          resetEpoch={resetEpoch}
          onChange={(key, value) =>
            updateAppearance((current) => {
              const colors = { ...current.colors };
              if (value) colors[key] = value;
              else delete colors[key];
              return { ...current, colors };
            })
          }
        />
      </Card>
    </>
  );
}
