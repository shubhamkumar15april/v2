"use client";

import React, { useRef } from "react";
import { Search, X } from "lucide-react";
import { cn } from "../lib/utils";
import { Button } from "./button";
import { useScrollEdges } from "./use-scroll-edges";

/**
 * The toolbar above a list, the same on every page: search, then filters, then "Clear filters" while any is on, and
 * the view settings ("Customize") at the far end. On phones the filters are one row that scrolls sideways.
 */
export function FilterBar({
  children,
  active = false,
  onClear,
  view,
  className,
}: {
  children?: React.ReactNode;
  /** True while a search or a filter narrows the list. */
  active?: boolean;
  onClear?: () => void;
  /** Changes how the list looks, not what is in it: `ViewCustomizer`, a layout switch. */
  view?: React.ReactNode;
  className?: string;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useScrollEdges(strip);
  const parts = React.Children.toArray(children);
  const isSearch = (part: React.ReactNode) => React.isValidElement(part) && part.type === SearchField;
  const filters = parts.filter((part) => !isSearch(part));
  const canClear = active && onClear;
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {parts.filter(isSearch)}
      {filters.length > 0 || canClear ? (
        <div ref={strip} className="filter-strip scroll-fade">
          {filters}
          {canClear ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              allowOffline
              onClick={onClear}
              className="px-2.5 text-sm max-sm:-order-1"
            >
              Clear filters
            </Button>
          ) : null}
        </div>
      ) : null}
      {view ? <div className="ml-auto flex items-center gap-2">{view}</div> : null}
    </div>
  );
}

export function SearchField({
  label,
  value,
  onChange,
  placeholder,
  className,
}: {
  /** The accessible name, such as "Search leads". */
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={cn("search-field relative min-w-0 flex-1 basis-48 sm:max-w-72", className)}>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
        aria-hidden="true"
      />
      <input
        ref={input}
        type="search"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder ?? label}
        className="field field-sm w-full pr-10 pl-9"
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
          className="absolute top-1/2 right-1 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/** One filter with its name inside the box ("Stage  All stages"); it takes the accent colour while it narrows the list. */
export function FilterSelect({
  label,
  name,
  value,
  neutral = "",
  onChange,
  disabled = false,
  children,
  className,
}: {
  /** The short name shown in the box. */
  label: string;
  /** The accessible name, when it says more than `label`. */
  name?: string;
  value: string | number;
  /** The value that filters nothing. */
  neutral?: string | number;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** The `<option>`s. */
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label
      className={cn("filter-control", className)}
      data-active={value !== neutral || undefined}
      data-disabled={disabled || undefined}
    >
      <span className="filter-control-name">{label}</span>
      <select
        aria-label={name ?? label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </label>
  );
}

/** A yes/no filter in the same box as the others. */
export function FilterCheck({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label
      className="filter-control cursor-pointer"
      data-active={checked || undefined}
      data-disabled={disabled || undefined}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="ml-3 h-4 w-4"
      />
      <span className="pr-3 pl-2">{label}</span>
    </label>
  );
}
