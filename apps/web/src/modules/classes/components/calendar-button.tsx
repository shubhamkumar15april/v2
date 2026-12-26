"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { formatDate } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { addDays, monthName, monthStart, monthWeeks, weekStart } from "../lib/class-week";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const iconButton =
  "inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent-text)] sm:h-9 sm:w-9";

/** How far a key moves the focused day. Page keys move a month and are handled apart. */
const STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** The same day of another month, or its last day when the month is shorter. */
function sameDayIn(day: string, offset: number): string {
  const last = addDays(monthStart(day, offset + 1), -1);
  const wanted = `${monthStart(day, offset).slice(0, 8)}${day.slice(8)}`;
  return wanted > last ? last : wanted;
}

/**
 * The dates shown, as a button that opens a small month calendar. Choosing a day calls `onChange` and closes it. Arrow
 * keys move by day and week, Page Up and Page Down by month, Escape closes.
 */
export function CalendarButton({
  label,
  day,
  today,
  highlightWeek,
  onChange,
}: {
  /** The dates on screen, such as "21 Dec 2026 – 27 Dec 2026". */
  label: string;
  day: string;
  today: string;
  /** Marks the whole week of `day`, for a page that shows a week. */
  highlightWeek: boolean;
  onChange: (day: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`Calendar: ${label}`}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-10 items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm font-medium text-[var(--color-text-primary)] tabular-nums hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent-text)]"
      >
        <CalendarDays className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
        <span>{label}</span>
      </button>
      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Choose a date"
          className="glass-popover absolute top-full left-0 z-40 mt-2 w-[19.5rem] max-w-[calc(100vw-2.5rem)] rounded-2xl border border-[var(--color-border)] p-3"
        >
          <MonthDays
            day={day}
            today={today}
            highlightWeek={highlightWeek}
            onChange={(next) => {
              onChange(next);
              close();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function MonthDays({
  day,
  today,
  highlightWeek,
  onChange,
}: {
  day: string;
  today: string;
  highlightWeek: boolean;
  onChange: (day: string) => void;
}) {
  // The day the keyboard is on; the month shown is the one it falls in.
  const [cursor, setCursor] = useState(day);
  const cursorRef = useRef<HTMLButtonElement>(null);
  const follow = useRef(true);
  const month = monthStart(cursor);
  const shownWeek = weekStart(day);

  useEffect(() => {
    if (follow.current) cursorRef.current?.focus();
  }, [cursor]);

  // The month arrows keep the focus on themselves, so they can be pressed again.
  const turn = (offset: number) => {
    follow.current = false;
    setCursor(sameDayIn(cursor, offset));
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    let next: string | null = null;
    const step = STEP[e.key];
    if (step !== undefined) next = addDays(cursor, step);
    else if (e.key === "Home") next = weekStart(cursor);
    else if (e.key === "End") next = addDays(weekStart(cursor), 6);
    else if (e.key === "PageUp" || e.key === "PageDown") next = sameDayIn(cursor, e.key === "PageUp" ? -1 : 1);
    if (!next) return;
    e.preventDefault();
    follow.current = true;
    setCursor(next);
  };

  return (
    <>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" aria-label="Previous month" onClick={() => turn(-1)} className={iconButton}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <p aria-live="polite" className="text-sm font-semibold text-[var(--color-text-primary)]">
          {monthName(month)}
        </p>
        <button type="button" aria-label="Next month" onClick={() => turn(1)} className={iconButton}>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <table className="w-full table-fixed border-separate border-spacing-y-0.5" onKeyDown={onKeyDown}>
        <caption className="sr-only">{monthName(month)}</caption>
        <thead>
          <tr>
            {WEEKDAYS.map((name) => (
              <th key={name} scope="col" className="pb-1 text-xs font-medium text-[var(--color-text-secondary)]">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(month).map((week) => (
            <tr key={week[0]}>
              {week.map((iso) => {
                const chosen = highlightWeek ? weekStart(iso) === shownWeek : iso === day;
                return (
                  <td
                    key={iso}
                    className={cn(
                      "p-0 text-center",
                      chosen && "bg-[var(--color-accent-soft)]",
                      chosen && (highlightWeek ? "first:rounded-l-lg last:rounded-r-lg" : "rounded-lg"),
                    )}
                  >
                    <button
                      ref={iso === cursor ? cursorRef : undefined}
                      type="button"
                      tabIndex={iso === cursor ? 0 : -1}
                      aria-label={formatDate(iso)}
                      aria-pressed={chosen}
                      aria-current={iso === today ? "date" : undefined}
                      onClick={() => onChange(iso)}
                      className={cn(
                        "h-10 w-full rounded-lg text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-[var(--color-accent-text)] sm:h-9",
                        iso === today
                          ? "bg-[var(--color-accent)] font-semibold text-[var(--color-accent-ink)]"
                          : cn(
                              "hover:bg-[var(--color-bg-hover)]",
                              iso.slice(0, 7) === month.slice(0, 7)
                                ? "text-[var(--color-text-primary)]"
                                : "text-[var(--color-text-secondary)] opacity-70",
                            ),
                      )}
                    >
                      {Number(iso.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <button
        type="button"
        onClick={() => onChange(today)}
        className="mt-2 min-h-10 w-full rounded-lg text-sm font-semibold text-[var(--color-accent-text)] hover:bg-[var(--color-bg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent-text)] sm:min-h-9"
      >
        Go to today
      </button>
    </>
  );
}
