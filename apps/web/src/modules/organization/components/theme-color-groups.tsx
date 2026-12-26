"use client";

import { useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import {
  normalizeThemeColor,
  THEME_COLOR_DEFINITIONS,
  THEME_COLOR_GROUPS,
  type ThemeColor,
  type ThemeColors,
} from "@/shared/theme/appearance";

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
          className="field field-sm w-full min-w-0"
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
          Enter a hex color like #2563EB.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Every colour of the shown mode, in three groups. Each group is a tile with its colours on it; choosing one opens its
 * fields below, one group at a time.
 */
export function ThemeColorGroups({
  mode,
  custom,
  getColor,
  resetEpoch,
  onChange,
}: {
  mode: "light" | "dark";
  custom: ThemeColors;
  getColor: (color: ThemeColor) => string;
  /** Changes when the mode was reset, so half-typed values go too. */
  resetEpoch: number;
  onChange: (color: ThemeColor, value: string | undefined) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const shown = THEME_COLOR_GROUPS.find((group) => group.label === open);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 @2xl:grid-cols-3">
        {THEME_COLOR_GROUPS.map(({ label, colors }) => {
          const keys = Object.keys(colors) as ThemeColor[];
          const changed = keys.filter((key) => custom[key] !== undefined).length;
          const active = label === open;
          return (
            <button
              key={label}
              type="button"
              aria-expanded={active}
              aria-controls={active ? "theme-color-fields" : undefined}
              onClick={() => setOpen(active ? null : label)}
              className={cn(
                "min-w-0 rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent-text)]",
                active
                  ? "border-[var(--color-accent-text)] bg-[var(--color-accent-soft)]"
                  : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] hover:border-[var(--color-border-strong)]",
              )}
            >
              <span className="flex items-center justify-between gap-2 text-sm font-medium text-[var(--color-text-primary)]">
                <span>{label}</span>
                <ChevronDown
                  className={cn("size-4 text-[var(--color-text-secondary)]", active && "rotate-180")}
                  aria-hidden="true"
                />
              </span>
              <span aria-hidden="true" className="mt-2.5 flex h-6 overflow-hidden rounded-md">
                {keys.slice(0, 8).map((key) => (
                  <span key={key} className="flex-1" style={{ backgroundColor: getColor(key) }} />
                ))}
              </span>
              <span className="mt-2 block text-xs text-[var(--color-text-secondary)]">
                {keys.length} colors{changed > 0 ? ` · ${changed} changed` : ""}
              </span>
            </button>
          );
        })}
      </div>
      {shown ? (
        <div
          id="theme-color-fields"
          role="group"
          aria-label={`${shown.label}, ${mode} mode`}
          className="grid gap-4 rounded-xl border border-[var(--color-border)] p-4 @xl:grid-cols-2 @5xl:grid-cols-3"
        >
          {(Object.keys(shown.colors) as ThemeColor[]).map((key) => (
            <ThemeColorField
              key={`${mode}-${key}-${resetEpoch}`}
              color={key}
              value={getColor(key)}
              customized={custom[key] !== undefined}
              onChange={(value) => onChange(key, value)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
