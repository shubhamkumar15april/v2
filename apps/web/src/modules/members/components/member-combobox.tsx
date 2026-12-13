"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { useDemoStore } from "@/demo/demo-store";

export interface MemberComboboxOption {
  id: string;
  displayName: string;
  memberCode?: string | null;
  phone?: string | null;
  accessStatus?: string | null;
}

export interface MemberComboboxProps {
  id?: string;
  label: string;
  value: string;
  onChange: (memberId: string, option?: MemberComboboxOption | null) => void;
  required?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  helperText?: string;
  /** Optional pre-scoped options (e.g. trainer-assigned members). Disables global /members lookup. */
  localOptions?: MemberComboboxOption[];
  /** Optional initial option metadata if already loaded by parent. */
  selectedHint?: MemberComboboxOption | null;
}

interface ServerMemberRow {
  id: string;
  memberCode?: string | null;
  displayName: string;
  phone?: string | null;
  accessStatus?: string | null;
}

interface ServerMemberProfile {
  id: string;
  memberCode?: string | null;
  firstName: string;
  lastName: string;
  phone?: string | null;
  accessStatus?: string | null;
}

export function MemberCombobox({
  id,
  label,
  value,
  onChange,
  required = false,
  placeholder = "Search by name, code (FG-0001), or phone…",
  disabled = false,
  className = "",
  helperText,
  localOptions,
  selectedHint = null,
}: MemberComboboxProps) {
  const generatedId = useId();
  const inputId = id ?? `member-combobox-${generatedId}`;
  const listboxId = `${inputId}-listbox`;
  const containerRef = useRef<HTMLDivElement>(null);

  const demoMode = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const { state: demoState } = useDemoStore();

  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [remoteOptions, setRemoteOptions] = useState<MemberComboboxOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [cachedById, setCachedById] = useState<Record<string, MemberComboboxOption>>({});

  // Build client-side source list when localOptions or Demo mode is active
  const localSource = useMemo<MemberComboboxOption[] | null>(() => {
    if (localOptions) {
      return localOptions;
    }
    if (demoMode) {
      return demoState.members.map((m) => ({
        id: m.id,
        displayName: `${m.firstName} ${m.lastName}`.trim(),
        memberCode: m.memberCode,
        phone: m.phone,
        accessStatus: null,
      }));
    }
    return null;
  }, [localOptions, demoMode, demoState.members]);

  // Filter local options when using localSource
  const filteredLocalOptions = useMemo(() => {
    if (!localSource) return [];
    const term = query.trim().toLowerCase();
    const matched = term
      ? localSource.filter((opt) => {
          const name = opt.displayName.toLowerCase();
          const code = (opt.memberCode ?? "").toLowerCase();
          const phone = (opt.phone ?? "").toLowerCase();
          return name.includes(term) || code.includes(term) || phone.includes(term);
        })
      : localSource;
    return matched.slice(0, 15);
  }, [localSource, query]);

  const options = localSource ? filteredLocalOptions : remoteOptions;

  // Hydrate pre-selected member ID in Server Mode when not yet known locally
  useEffect(() => {
    if (!value || localSource || !authenticated) return;
    if (selectedHint?.id === value || cachedById[value]) return;

    let cancelled = false;
    apiFetch<ServerMemberProfile>(`/api/v1/members/${encodeURIComponent(value)}`)
      .then((res) => {
        if (cancelled) return;
        const opt: MemberComboboxOption = {
          id: res.data.id,
          displayName: `${res.data.firstName} ${res.data.lastName}`.trim() || res.data.id,
          memberCode: res.data.memberCode ?? null,
          phone: res.data.phone ?? null,
          accessStatus: res.data.accessStatus ?? null,
        };
        setCachedById((prev) => ({ ...prev, [opt.id]: opt }));
      })
      .catch(() => {
        // Fallback smoothly to raw ID if single-member fetch is unavailable
      });

    return () => {
      cancelled = true;
    };
  }, [value, localSource, authenticated, selectedHint, cachedById, apiFetch]);

  // Debounced server-side member search while open in Server Mode
  useEffect(() => {
    if (localSource || !open || !authenticated || disabled) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      setFetchError(null);
      const qs = new URLSearchParams();
      if (query.trim()) {
        qs.set("q", query.trim());
      }
      qs.set("limit", "12");

      apiFetch<{ items: ServerMemberRow[] }>(`/api/v1/members?${qs.toString()}`)
        .then((res) => {
          if (cancelled) return;
          const mapped: MemberComboboxOption[] = res.data.items.map((item) => ({
            id: item.id,
            displayName: item.displayName,
            memberCode: item.memberCode ?? null,
            phone: item.phone ?? null,
            accessStatus: item.accessStatus ?? null,
          }));
          setRemoteOptions(mapped);
          setCachedById((prev) => {
            if (mapped.length === 0) return prev;
            const next = { ...prev };
            for (const opt of mapped) {
              next[opt.id] = opt;
            }
            return next;
          });
          setActiveIndex(0);
          setLoading(false);
        })
        .catch(() => {
          if (cancelled) return;
          setFetchError("Could not search members right now.");
          setLoading(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [localSource, open, authenticated, disabled, query, apiFetch]);

  // Close popover on outside click
  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setEditing(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, []);

  const selectedOption = useMemo<MemberComboboxOption | null>(() => {
    if (!value) return null;
    if (selectedHint?.id === value) return selectedHint;
    if (localSource) {
      const found = localSource.find((opt) => opt.id === value);
      if (found) return found;
    }
    if (cachedById[value]) return cachedById[value];
    return { id: value, displayName: value };
  }, [value, selectedHint, localSource, cachedById]);

  const inputValue = editing
    ? query
    : selectedOption
      ? `${selectedOption.displayName}${selectedOption.memberCode ? ` (${selectedOption.memberCode})` : ""}`
      : "";

  const selectOption = (opt: MemberComboboxOption) => {
    setCachedById((prev) => ({ ...prev, [opt.id]: opt }));
    onChange(opt.id, opt);
    setEditing(false);
    setOpen(false);
    setQuery("");
  };

  const clearSelection = () => {
    onChange("", null);
    setQuery("");
    setEditing(true);
    setOpen(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setEditing(true);
        return;
      }
      setActiveIndex((prev) => (options.length > 0 ? (prev + 1) % options.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setEditing(true);
        return;
      }
      setActiveIndex((prev) =>
        options.length > 0 ? (prev - 1 + options.length) % options.length : 0,
      );
    } else if (e.key === "Enter" && open && options.length > 0) {
      e.preventDefault();
      const target = options[activeIndex] ?? options[0];
      if (target) {
        selectOption(target);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
      setEditing(false);
      setQuery("");
    }
  };

  const activeDescendantId =
    open && options[activeIndex] ? `${listboxId}-opt-${options[activeIndex].id}` : undefined;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="block text-sm font-medium text-[var(--color-text)]">
          {label}
        </label>
        {value && !disabled ? (
          <button
            type="button"
            onClick={clearSelection}
            className="text-xs font-medium text-[var(--color-accent-text)] hover:underline"
          >
            Clear
          </button>
        ) : null}
      </div>

      <input
        id={inputId}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={activeDescendantId}
        required={required && !value}
        disabled={disabled}
        value={inputValue}
        placeholder={placeholder}
        autoComplete="off"
        onFocus={() => {
          if (disabled) return;
          setEditing(true);
          setQuery("");
          setOpen(true);
        }}
        onChange={(e) => {
          setEditing(true);
          setQuery(e.target.value);
          setOpen(true);
          setActiveIndex(0);
        }}
        onKeyDown={handleKeyDown}
        className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-accent)] focus:outline-none disabled:opacity-60"
      />

      {helperText ? (
        <p className="mt-1 text-xs text-[var(--color-text-muted)]">{helperText}</p>
      ) : null}

      {editing && !open && query.trim().length > 0 && !value ? (
        <p className="mt-1 text-xs text-[var(--color-danger)]">
          Pick a member from the dropdown list to select them.
        </p>
      ) : null}

      {open ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={`${label} results`}
          className="absolute z-40 mt-1 max-h-64 w-full overflow-y-auto rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] p-1 shadow-[var(--shadow-md)]"
        >
          {loading ? (
            <li className="px-3 py-2 text-xs text-[var(--color-text-muted)]">
              Searching members…
            </li>
          ) : fetchError ? (
            <li className="px-3 py-2 text-xs text-[var(--color-danger)]">{fetchError}</li>
          ) : options.length === 0 ? (
            <li className="px-3 py-2 text-xs text-[var(--color-text-muted)]">
              {query.trim() ? `No members match "${query.trim()}".` : "No members found."}
            </li>
          ) : (
            options.map((opt, idx) => {
              const isActive = idx === activeIndex;
              const isSelected = opt.id === value;
              return (
                <li
                  key={opt.id}
                  id={`${listboxId}-opt-${opt.id}`}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    // Use mousedown so selection happens before input blur closes the list
                    e.preventDefault();
                    selectOption(opt);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-sm ${
                    isActive
                      ? "bg-[var(--color-bg-subtle)] text-[var(--color-text)]"
                      : "text-[var(--color-text-secondary)]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-[var(--color-text)]">
                      {opt.displayName}
                    </span>
                    <span className="block truncate text-xs text-[var(--color-text-muted)]">
                      {[opt.memberCode, opt.phone, opt.accessStatus].filter(Boolean).join(" · ") ||
                        opt.id}
                    </span>
                  </div>
                  {isSelected ? (
                    <span className="shrink-0 text-xs font-medium text-[var(--color-accent-text)]">
                      Selected
                    </span>
                  ) : null}
                </li>
              );
            })
          )}
        </ul>
      ) : null}
    </div>
  );
}
