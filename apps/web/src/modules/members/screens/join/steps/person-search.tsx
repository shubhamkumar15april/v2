"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Search, UserPlus } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { useDemoStore } from "@/demo/demo-store";
import { listLeads } from "@/modules/leads";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { Avatar } from "@/shared/ui/avatar";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { listMembers } from "../../../api/members";
import { MemberStatusBadge } from "../../../components/member-status-badge";
import { personSearchTerm } from "../enroll-pay-model";
import { JoinAlert, joinInputClass, joinLabelClass } from "../join-flow";

const PAGE = 8;

interface FoundPerson {
  kind: "existing" | "lead";
  id: string;
  name: string;
  detail: string;
  /** A member's standing; a lead shows "Enquiry". */
  status?: string;
}

const line = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

/** Members and open enquiries matching `query`, in one list. Nothing is asked for before two characters. */
function usePersonSearch(query: string) {
  const demo = isDemoMode();
  const { state, getDerivedMemberStatus } = useDemoStore();
  const { authenticated, apiFetch } = useSession();
  const [answer, setAnswer] = useState<{ q: string; people: FoundPerson[]; error: string | null } | null>(null);
  const q = personSearchTerm(query);

  const demoPeople = useMemo<FoundPerson[]>(() => {
    if (!demo || !q) return [];
    const needle = q.toLowerCase();
    return state.members
      .filter((m) => m.status !== "anonymized")
      .filter((m) =>
        [`${m.firstName} ${m.lastName}`, m.memberCode, m.phone, m.email].some((v) => v?.toLowerCase().includes(needle)),
      )
      .slice(0, PAGE)
      .map((m) => ({
        kind: "existing",
        id: m.id,
        name: `${m.firstName} ${m.lastName}`.trim(),
        detail: line(m.memberCode, m.phone),
        status: getDerivedMemberStatus(m.id),
      }));
  }, [demo, getDerivedMemberStatus, q, state.members]);

  useEffect(() => {
    if (demo || !authenticated || !q) return;
    let active = true;
    const timer = setTimeout(() => {
      Promise.all([listMembers(apiFetch, { q, limit: PAGE }), listLeads(apiFetch, { q, limit: PAGE })])
        .then(([members, leads]) => {
          if (!active) return;
          const people: FoundPerson[] = [
            ...members.items.map((m) => ({
              kind: "existing" as const,
              id: m.id,
              name: m.displayName,
              detail: line(m.memberCode, m.phone),
              status: m.accessStatus,
            })),
            // An enquiry that already joined is found as a member.
            ...leads.items
              .filter((lead) => !lead.convertedMemberId)
              .map((lead) => ({
                kind: "lead" as const,
                id: lead.id,
                name: `${lead.firstName} ${lead.lastName}`.trim(),
                detail: line(lead.phone),
              })),
          ];
          setAnswer({ q, people, error: null });
        })
        .catch((err: unknown) => {
          if (!active) return;
          setAnswer({ q, people: [], error: err instanceof ApiProblemError ? err.message : "Could not search." });
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiFetch, authenticated, demo, q]);

  if (!q) return { state: "idle" as const, people: [], error: null };
  if (demo) return { state: "done" as const, people: demoPeople, error: null };
  if (!answer || answer.q !== q) return { state: "searching" as const, people: [], error: null };
  return { state: "done" as const, people: answer.people, error: answer.error };
}

/** The start of Enroll and pay: one search over members and enquiries, or a new member when nobody is found. */
export function PersonSearch({
  onMember,
  onLead,
  onNew,
}: {
  onMember: (memberId: string) => void;
  onLead: (leadId: string) => void;
  /** Opens the new member form, with what was searched for. */
  onNew: (query: string) => void;
}) {
  const [query, setQuery] = useState("");
  const { state, people, error } = usePersonSearch(query);
  const nobody = state === "done" && !error && people.length === 0;

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="person-search" className={joinLabelClass}>
          Search name or mobile number
        </label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
            aria-hidden="true"
          />
          <input
            id="person-search"
            type="search"
            placeholder="Name or mobile number"
            autoComplete="off"
            data-step-focus
            aria-describedby="person-search-state"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter must not submit the step around the search. With nobody found it opens the form.
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (nobody) onNew(query);
            }}
            className={cn(joinInputClass, "pl-9")}
          />
        </div>
        <p id="person-search-state" aria-live="polite" className="mt-1.5 text-xs text-[var(--color-text-secondary)]">
          {state === "idle"
            ? "Finds members and enquiries of this branch."
            : state === "searching"
              ? "Searching…"
              : nobody
                ? "Nobody found. Add them as a new member."
                : people.length > 0
                  ? "Choose the person, or add a new member."
                  : ""}
        </p>
      </div>
      {error ? <JoinAlert>{error}</JoinAlert> : null}
      {people.length > 0 ? (
        <ul
          aria-label="People found"
          className="max-h-96 divide-y divide-[var(--color-border)] overflow-y-auto rounded-xl border border-[var(--color-border)]"
        >
          {people.map((person) => (
            <li key={`${person.kind}/${person.id}`}>
              <button
                type="button"
                onClick={() => (person.kind === "lead" ? onLead(person.id) : onMember(person.id))}
                className="flex min-h-11 w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-[var(--color-bg-subtle)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent-text)]"
              >
                <Avatar name={person.name} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-[var(--color-text-primary)]">{person.name}</span>
                  <span className="block text-xs text-[var(--color-text-secondary)] tabular-nums">{person.detail}</span>
                </span>
                {person.kind === "lead" ? (
                  <StatusBadge tone="scheduled" label="Enquiry" />
                ) : (
                  <MemberStatusBadge status={person.status ?? ""} />
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Button type="button" variant={nobody ? "primary" : "secondary"} onClick={() => onNew(query)}>
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        <span>Add new member</span>
      </Button>
    </div>
  );
}
