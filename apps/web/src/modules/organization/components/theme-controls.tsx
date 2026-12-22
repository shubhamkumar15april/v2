"use client";

import { useState, useSyncExternalStore } from "react";
import { Check, ChevronDown, CircleHelp, LayoutGrid, RotateCcw, Users } from "lucide-react";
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
  normalizeThemeColor,
  THEME_COLOR_DEFINITIONS,
  THEME_COLOR_GROUPS,
  type ThemeAppearance,
  type ThemeColor,
} from "@/shared/theme/appearance";
import { useTheme, type ForgeThemeMode } from "@/shared/theme/theme-context";
import { cn } from "@/shared/lib/utils";

const REDUCED_TRANSPARENCY = "(prefers-reduced-transparency: reduce)";

function subscribeTransparency(onChange: () => void) {
  const media = window.matchMedia(REDUCED_TRANSPARENCY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function readReducedTransparency() {
  return window.matchMedia(REDUCED_TRANSPARENCY).matches;
}

function ThemeColorField({
  color,
  value,
  customized,
  onChange,
}: {
  color: ThemeColor;
  value: string;
  customized: boolean;
  onChange: (next: string | undefined) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [label] = THEME_COLOR_DEFINITIONS[color];
  const fieldId = `theme-color-${color}`;

  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={fieldId} className="text-xs font-medium">
        {label}
      </label>
      <div className="flex items-center gap-1.5">
        <input
          aria-label={`Pick ${label.toLowerCase()} color`}
          type="color"
          value={value.toLowerCase()}
          onChange={(event) => {
            setDraft(null);
            setInvalid(false);
            onChange(event.target.value);
          }}
          className="h-10 w-10 shrink-0 cursor-pointer rounded-lg border border-[var(--color-border-strong)] p-0.5"
        />
        <input
          id={fieldId}
          type="text"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${fieldId}-error` : undefined}
          value={draft ?? value}
          onChange={(event) => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
          onBlur={() => {
            if (draft === null) return;
            const hex = normalizeThemeColor(draft.trim());
            if (!hex) {
              setInvalid(true);
              return;
            }
            setDraft(null);
            if (hex !== value) onChange(hex);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
            if (event.key === "Escape") {
              setDraft(null);
              setInvalid(false);
            }
          }}
          autoComplete="off"
          spellCheck={false}
          maxLength={7}
          className="h-10 w-full min-w-0 rounded-lg border border-[var(--color-border)] px-2 font-mono text-xs"
        />
        <button
          type="button"
          title={`Reset ${label.toLowerCase()}`}
          aria-label={`Reset ${label.toLowerCase()}`}
          disabled={!customized && draft === null}
          onClick={() => {
            setDraft(null);
            setInvalid(false);
            if (customized) onChange(undefined);
          }}
          className="flex size-9 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] disabled:opacity-25 disabled:hover:bg-transparent"
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      {invalid ? (
        <p id={`${fieldId}-error`} className="text-xs text-[var(--color-danger-text)]">
          Enter a hex color like #5B4FD6.
        </p>
      ) : null}
    </div>
  );
}

function ThemePreview() {
  return (
    <figure aria-hidden="true" className="min-w-0">
      <figcaption className="mb-2 text-xs font-semibold">Live preview</figcaption>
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

export function ThemeControls() {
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
    <section
      aria-labelledby="theme-controls-heading"
      className="space-y-4 rounded-2xl border border-[var(--color-border)] p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="theme-controls-heading" className="text-sm font-semibold">
            Theme
          </h3>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
            Changes apply immediately and are saved separately for light and dark mode.
          </p>
        </div>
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
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-4">
          <div>
            <label htmlFor="pref-theme" className="mb-1.5 block text-xs font-semibold">
              Color mode
            </label>
            <select
              id="pref-theme"
              value={mode}
              onChange={(event) => setMode(event.target.value as ForgeThemeMode)}
              className="min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm"
            >
              <option value="dark">Obsidian Dark</option>
              <option value="light">Studio Light</option>
              <option value="system">System Preference</option>
            </select>
          </div>
          <div>
            <div className="flex items-center justify-between gap-2 text-xs font-semibold">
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
              className="my-1 h-5 w-full cursor-pointer accent-[var(--color-accent)]"
            />
            <div aria-hidden="true" className="flex justify-between text-[11px] text-[var(--color-text-secondary)]">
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

      <div>
        <p className="mb-2 text-xs font-semibold">Accent presets</p>
        <div className="flex flex-wrap gap-2">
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
                  "inline-flex min-h-9 items-center gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors",
                  active
                    ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)]"
                    : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] hover:bg-[var(--color-bg-hover)]",
                )}
              >
                <span
                  aria-hidden="true"
                  className="size-3.5 rounded-full border border-[var(--color-border-strong)]"
                  style={{ backgroundColor: preset.swatch }}
                />
                {preset.label.split(" ")[0]}
                {active ? <Check className="size-3 text-[var(--color-accent-text)]" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-[var(--color-text-secondary)]">
          Presets set the base accent in both modes. Custom colors take priority.
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold first-letter:uppercase">{resolved} mode colors</p>
        {lowContrast ? (
          <p
            role="status"
            className="rounded-lg bg-[var(--color-warning-bg)] p-2 text-xs text-[var(--color-warning-text)]"
          >
            Some text and background combinations may be difficult to read.
          </p>
        ) : null}
        {THEME_COLOR_GROUPS.map(({ label, colors }) => (
          <details
            key={label}
            className="group rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/45"
          >
            <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 text-xs font-medium [&::-webkit-details-marker]:hidden">
              {label}
              <ChevronDown
                className="size-4 text-[var(--color-text-secondary)] group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="grid gap-3 border-t border-[var(--color-border)] p-3 sm:grid-cols-2 xl:grid-cols-3">
              {(Object.keys(colors) as ThemeColor[]).map((key) => (
                <ThemeColorField
                  key={`${resolved}-${key}-${resetEpoch}`}
                  color={key}
                  value={getColor(key)}
                  customized={appearance.colors[key] !== undefined}
                  onChange={(value) =>
                    updateAppearance((current) => {
                      const colors = { ...current.colors };
                      if (value) colors[key] = value;
                      else delete colors[key];
                      return { ...current, colors };
                    })
                  }
                />
              ))}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
