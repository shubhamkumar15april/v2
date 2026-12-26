"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { commandEntries } from "../../navigation/nav-model";

/**
 * The universal command palette (Ctrl/⌘ K): filters the destinations the role can open, and for desk roles and
 * trainers falls back to a member search.
 */
export function CommandPalette({
  open,
  onOpenChange,
  role,
  demo,
  isStaff,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  role: string | null;
  demo: boolean;
  isStaff: boolean;
}) {
  const router = useRouter();
  const [quickQuery, setQuickQuery] = useState("");

  const roleDestinations = commandEntries({ role, demo });
  const quickNeedle = quickQuery.trim().toLowerCase();
  const quickRoutes = !quickNeedle
    ? roleDestinations
    : roleDestinations.filter(
        (item) =>
          item.label.toLowerCase().includes(quickNeedle) ||
          item.category.toLowerCase().includes(quickNeedle) ||
          item.keywords.toLowerCase().includes(quickNeedle) ||
          item.href.toLowerCase().includes(quickNeedle),
      );

  const runMemberSearch = () => {
    const q = quickQuery.trim();
    onOpenChange(false);
    setQuickQuery("");
    if (!q) return;
    router.push(`/members?q=${encodeURIComponent(q)}`);
  };

  const handleQuickMemberSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickQuery.trim();
    onOpenChange(false);
    setQuickQuery("");
    if (!q) return;
    if (quickRoutes[0]) {
      router.push(quickRoutes[0].href);
      return;
    }
    if (isStaff || role === "trainer") {
      router.push(`/members?q=${encodeURIComponent(q)}`);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
        <Dialog.Content className="fixed top-12 left-1/2 z-50 max-h-[calc(100vh-4rem)] w-[92vw] max-w-xl -translate-x-1/2 overflow-y-auto rounded-2xl border border-[var(--color-border)] glass-popover p-4 sm:top-20">
          <Dialog.Description className="sr-only">
            Search destinations across Forge or find members by name{role === "trainer" ? "" : ", phone,"} or code.
          </Dialog.Description>
          <div className="mb-3 flex items-center justify-between">
            <Dialog.Title className="font-display text-sm font-semibold text-[var(--color-text-primary)]">
              Command Palette
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close search dialog"
                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <form onSubmit={handleQuickMemberSearch} className="flex gap-2">
            <input
              type="text"
              autoFocus
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder="Search members, payments, classes, trainers..."
              className="field min-w-0 flex-1"
            />
            {quickQuery.trim() && (isStaff || role === "trainer") ? (
              <button
                type="button"
                onClick={runMemberSearch}
                className="min-h-11 shrink-0 rounded-xl bg-[var(--color-accent)] px-3.5 text-xs font-semibold text-[var(--color-accent-ink)]"
              >
                Find member
              </button>
            ) : null}
          </form>
          {quickRoutes.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-[var(--color-border)] px-3 py-4 text-center text-xs text-[var(--color-text-secondary)]">
              {isStaff || role === "trainer"
                ? `No page named "${quickQuery.trim()}". Press Enter to search members.`
                : `No destinations match "${quickQuery.trim()}".`}
            </p>
          ) : (
            <ul className="forge-scroll mt-3 max-h-72 space-y-1 overflow-y-auto pr-1">
              {quickRoutes.slice(0, 12).map((item) => (
                <li key={`${item.category}-${item.href}`}>
                  <Link
                    href={item.href}
                    onClick={() => {
                      onOpenChange(false);
                      setQuickQuery("");
                    }}
                    className="flex items-center justify-between rounded-xl px-3 py-2 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="rounded-md bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-text-secondary)]">
                        {item.category}
                      </span>
                      <span>{item.label}</span>
                    </span>
                    <span className="text-xs font-medium text-[var(--color-text-secondary)]">Open</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
