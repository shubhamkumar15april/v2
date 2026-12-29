"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Search, User, X } from "lucide-react";
import { commandEntries } from "../../navigation/nav-model";
import { useNavAudience } from "../../navigation/secondary-layout";
import { useReturnFocus } from "../../ui/return-focus";
import { useMemberMatches } from "./use-member-matches";

const ROW_CLASS =
  "group flex min-h-11 items-center gap-3 rounded-xl px-2.5 py-1.5 text-sm text-[var(--color-text-primary)] transition-colors hover:bg-[var(--color-bg-subtle)] focus-visible:bg-[var(--color-bg-subtle)] focus-visible:outline-none";

const ICON_CLASS =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] group-hover:bg-[var(--color-accent-soft)] group-hover:text-[var(--color-accent-text)]";

/**
 * The universal command palette (Ctrl/⌘ K): filters the destinations the role can open and, for desk roles and
 * trainers, lists matching members as you type. Enter opens the first line shown.
 */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const returnFocus = useReturnFocus({ startInField: "always" });
  const [quickQuery, setQuickQuery] = useState("");

  const audience = useNavAudience();
  const roleDestinations = commandEntries(audience);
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

  const canFindMembers = audience.can("members.read");
  const { members, searching } = useMemberMatches(quickQuery, {
    enabled: open && canFindMembers,
  });
  // A page called what was typed comes first; a page that only mentions it comes after the people.
  const pagesFirst = quickRoutes.some((item) => item.label.toLowerCase().includes(quickNeedle));

  const close = () => {
    onOpenChange(false);
    setQuickQuery("");
  };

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
    const page = quickRoutes[0]?.href;
    const member = members[0] ? `/members/view?id=${encodeURIComponent(members[0].id)}` : undefined;
    // While members are still being looked up, a page that only mentions the words is not the answer yet.
    const first = pagesFirst ? page : searching ? undefined : (member ?? page);
    if (first) {
      router.push(first);
      return;
    }
    if (canFindMembers) {
      router.push(`/members?q=${encodeURIComponent(q)}`);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
        <Dialog.Content
          {...returnFocus}
          className="fixed top-12 left-1/2 z-50 max-h-[calc(100vh-4rem)] w-[92vw] max-w-xl -translate-x-1/2 overflow-y-auto rounded-2xl border border-[var(--color-border)] glass-popover p-2 sm:top-20"
        >
          <Dialog.Description className="sr-only">
            Search destinations across Forge or find members by name{audience.can("members.read_all") ? ", phone," : ""}{" "}
            or code.
          </Dialog.Description>
          <Dialog.Title className="sr-only">Command Palette</Dialog.Title>
          <div className="flex items-center gap-2 border-b border-[var(--color-border)] pr-1 pb-2 pl-3">
            <Search className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
            <form onSubmit={handleQuickMemberSearch} className="flex min-w-0 flex-1 gap-2">
              <input
                type="text"
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="Search members, pages and actions"
                className="min-h-11 min-w-0 flex-1 border-0 bg-transparent! text-base outline-none sm:text-sm"
              />
              {quickQuery.trim() && canFindMembers ? (
                <button
                  type="button"
                  onClick={runMemberSearch}
                  className="accent-button my-1 min-h-9 shrink-0 rounded-lg px-3 text-xs font-semibold"
                >
                  All matches
                </button>
              ) : null}
            </form>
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
          {quickRoutes.length === 0 && members.length === 0 ? (
            <p
              role="status"
              className="mt-3 rounded-xl border border-dashed border-[var(--color-border)] px-3 py-4 text-center text-xs text-[var(--color-text-secondary)]"
            >
              {searching
                ? "Searching members…"
                : canFindMembers
                  ? `No page or member matches "${quickQuery.trim()}".`
                  : `No destinations match "${quickQuery.trim()}".`}
            </p>
          ) : (
            <div className="mt-2 flex max-h-[min(26rem,60vh)] flex-col overflow-y-auto">
              {members.length > 0 ? (
                <ul aria-label="Members" className={pagesFirst ? "order-2 space-y-0.5" : "space-y-0.5"}>
                  {members.map((member) => (
                    <li key={member.id}>
                      <Link
                        href={`/members/view?id=${encodeURIComponent(member.id)}`}
                        onClick={close}
                        className={ROW_CLASS}
                      >
                        <span className={ICON_CLASS}>
                          <User className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{member.name}</span>
                          <span className="block truncate text-xs text-[var(--color-text-secondary)]">
                            {member.detail}
                          </span>
                        </span>
                        <span className="text-xs text-[var(--color-text-secondary)]">Member</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
              <ul aria-label="Pages" className="space-y-0.5">
                {quickRoutes.slice(0, 12).map((item) => (
                  <li key={`${item.category}-${item.href}`}>
                    <Link href={item.href} onClick={close} className={ROW_CLASS}>
                      <span className={ICON_CLASS}>
                        <item.icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                      <span className="text-xs text-[var(--color-text-secondary)]">{item.category}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
