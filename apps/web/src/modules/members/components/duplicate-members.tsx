"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ShieldAlert, Users } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { useSession } from "@/shared/auth/session-context";
import { listMembers, type MemberListItem } from "../api/members";
import { StatusBadge } from "@/shared/ui/status-badge";
import { MemberStatusBadge } from "./member-status-badge";

interface DuplicateCandidate {
  id: string;
  memberCode: string;
  displayName: string;
  phone: string | null;
  accessStatus: string;
  matchReason: string;
  phoneConflict: boolean;
}

export type DuplicateCheckState = "idle" | "checking" | "done" | "failed";

/** The typed details existing members are compared with. */
export interface DuplicateQuery {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
}

function normalizeDigits(raw: string): string {
  return raw.replace(/\D+/g, "");
}

/** Existing members who look like the person being typed, by name, phone or email, as the desk types. */
export function useDuplicateMembers({ firstName, lastName, phone, email }: DuplicateQuery): {
  matches: DuplicateCandidate[];
  hasPhoneConflict: boolean;
  /** Whether what is typed now has been compared; `failed` when the search did not answer. */
  check: DuplicateCheckState;
} {
  const demo = isDemoMode();
  const { state: demoState, getDerivedMemberStatus } = useDemoStore();
  const { authenticated, branchId, apiFetch } = useSession();
  const [serverMatches, setServerMatches] = useState<DuplicateCandidate[]>([]);
  /** What the last answer was for, so a newer keystroke counts as not checked yet. */
  const [answered, setAnswered] = useState<{ typed: string; failed: boolean } | null>(null);

  const typedFullName = `${firstName} ${lastName}`.trim();
  const typedPhone = phone.trim();
  const typedEmail = email.trim();
  const typedDigits = normalizeDigits(typedPhone);

  const typed = [branchId, typedFullName, typedPhone, typedEmail].join("\n");

  const hasAnyDraftInput = typedFullName.length >= 1 || typedPhone.length >= 1 || typedEmail.length >= 2;

  // Demo mode live duplication matches computed synchronously as staff types
  const demoMatches = useMemo<DuplicateCandidate[]>(() => {
    if (!demo || !hasAnyDraftInput) return [];
    const nameTokens = typedFullName.toLowerCase().split(/\s+/).filter(Boolean);
    const emailLower = typedEmail.toLowerCase();

    const hits: DuplicateCandidate[] = [];
    for (const m of demoState.members) {
      if (m.status === "anonymized") continue;
      const fullName = `${m.firstName} ${m.lastName}`.trim();
      const lowerName = fullName.toLowerCase();
      const memberDigits = normalizeDigits(m.phone ?? "");
      const memberEmailLower = (m.email ?? "").toLowerCase();

      const phoneMatches =
        typedDigits.length >= 4 &&
        memberDigits.length >= 4 &&
        (memberDigits.endsWith(typedDigits) ||
          typedDigits.endsWith(memberDigits) ||
          memberDigits.includes(typedDigits));
      const exactPhone =
        typedDigits.length >= 7 &&
        memberDigits.length >= 7 &&
        (memberDigits === typedDigits || memberDigits.slice(-10) === typedDigits.slice(-10));
      const nameMatches = nameTokens.length > 0 && nameTokens.every((tok) => lowerName.includes(tok));
      const partialNameMatches =
        !nameMatches &&
        typedFullName.length >= 2 &&
        (lowerName.includes(typedFullName.toLowerCase()) ||
          (firstName.trim().length >= 2 && m.firstName.toLowerCase().includes(firstName.trim().toLowerCase())) ||
          (lastName.trim().length >= 2 && m.lastName.toLowerCase().includes(lastName.trim().toLowerCase())));
      const emailMatches = emailLower.length >= 3 && memberEmailLower.includes(emailLower);

      if (phoneMatches || nameMatches || partialNameMatches || emailMatches) {
        const reasons: string[] = [];
        if (exactPhone) reasons.push("Exact phone match");
        else if (phoneMatches) reasons.push("Similar phone");
        if (nameMatches || partialNameMatches) reasons.push("Matching name");
        if (emailMatches) reasons.push("Matching email");

        hits.push({
          id: m.id,
          memberCode: m.memberCode,
          displayName: fullName,
          phone: m.phone,
          accessStatus: getDerivedMemberStatus(m.id),
          matchReason: reasons.join(" · "),
          phoneConflict: exactPhone,
        });
      }
    }
    return hits.slice(0, 8);
  }, [
    demo,
    demoState.members,
    firstName,
    getDerivedMemberStatus,
    hasAnyDraftInput,
    lastName,
    typedDigits,
    typedEmail,
    typedFullName,
  ]);

  // Server mode live duplication matches queried as soon as user starts writing
  useEffect(() => {
    if (demo || !authenticated) return;
    if (!hasAnyDraftInput) {
      return;
    }

    let active = true;
    const timer = window.setTimeout(async () => {
      const terms = new Set<string>();
      if (typedFullName.length >= 1) terms.add(typedFullName);
      if (firstName.trim().length >= 2 && lastName.trim().length >= 1) terms.add(firstName.trim());
      if (typedDigits.length >= 4) terms.add(typedDigits.slice(-10));
      else if (typedPhone.length >= 3) terms.add(typedPhone);
      if (typedEmail.length >= 3) terms.add(typedEmail);

      let failed = false;
      const responses = await Promise.all(
        Array.from(terms)
          .slice(0, 3)
          .map((q) =>
            listMembers(apiFetch, { q, limit: 6 }).catch(() => {
              failed = true;
              return { items: [] as MemberListItem[], nextCursor: null };
            }),
          ),
      );
      if (!active) return;

      const merged = new Map<string, DuplicateCandidate>();
      for (const res of responses) {
        for (const item of res.items) {
          if (merged.has(item.id)) continue;
          const itemDigits = normalizeDigits(item.phone ?? "");
          const exactPhone =
            typedDigits.length >= 7 &&
            itemDigits.length >= 7 &&
            (itemDigits === typedDigits || itemDigits.slice(-10) === typedDigits.slice(-10));
          const similarPhone = !exactPhone && typedDigits.length >= 4 && itemDigits.includes(typedDigits);
          const nameHit =
            typedFullName.length >= 1 &&
            item.displayName.toLowerCase().includes(firstName.trim().toLowerCase() || lastName.trim().toLowerCase());

          const reasons: string[] = [];
          if (exactPhone) reasons.push("Exact phone conflict");
          else if (similarPhone) reasons.push("Similar phone");
          if (nameHit) reasons.push("Similar name");
          if (reasons.length === 0) reasons.push("Potential match");

          merged.set(item.id, {
            id: item.id,
            memberCode: item.memberCode,
            displayName: item.displayName,
            phone: item.phone,
            accessStatus: item.accessStatus,
            matchReason: reasons.join(" · "),
            phoneConflict: exactPhone,
          });
        }
      }
      setServerMatches(Array.from(merged.values()).slice(0, 8));
      setAnswered({ typed, failed });
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    apiFetch,
    authenticated,
    branchId,
    demo,
    firstName,
    hasAnyDraftInput,
    lastName,
    typed,
    typedDigits,
    typedEmail,
    typedFullName,
    typedPhone,
  ]);

  const matches = demo ? demoMatches : hasAnyDraftInput ? serverMatches : [];
  const hasPhoneConflict = matches.some((m) => m.phoneConflict);

  const check: DuplicateCheckState = !hasAnyDraftInput
    ? "idle"
    : demo
      ? "done"
      : answered?.typed !== typed
        ? "checking"
        : answered.failed
          ? "failed"
          : "done";

  return { matches, hasPhoneConflict, check };
}

/** What the comparison found so far, when it found nobody. A match is shown by `DuplicateMembers` instead. */
export function DuplicateCheck({ matches, check }: { matches: readonly unknown[]; check: DuplicateCheckState }) {
  if (matches.length > 0) return null;
  return (
    <Card className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-sm">Duplicate check</CardTitle>
        {check === "done" ? <StatusBadge tone="active" label="No match" /> : null}
      </div>
      <p aria-live="polite" className="text-[13px] text-[var(--color-text-secondary)]">
        {check === "idle"
          ? "Members of this branch are compared by name, phone and email as you type."
          : check === "checking"
            ? "Checking…"
            : check === "failed"
              ? "The check did not finish. The mobile number is checked again when you save."
              : "No member of this branch looks like what is typed so far."}
      </p>
    </Card>
  );
}

/** "Is this the same person?": shown only when something typed matches an existing member. */
export function DuplicateMembers({
  matches,
  hasPhoneConflict,
  actionLabel,
  onUse,
}: {
  matches: DuplicateCandidate[];
  hasPhoneConflict: boolean;
  actionLabel: string;
  onUse: (memberId: string) => void;
}) {
  if (matches.length === 0) return null;
  return (
    <Card
      aria-live="polite"
      className={
        hasPhoneConflict ? "space-y-3 border-[var(--color-warning)]/60 bg-[var(--color-warning)]/5" : "space-y-3"
      }
    >
      <div className="flex items-center gap-2.5">
        <span
          className={
            hasPhoneConflict
              ? "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-warning)]/20 text-[var(--color-warning-text)]"
              : "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
          }
        >
          {hasPhoneConflict ? (
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Users className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
        <div>
          <CardTitle className="text-sm">Already a member?</CardTitle>
          <p className="text-xs text-[var(--color-text-secondary)]">
            {hasPhoneConflict
              ? "This mobile number belongs to an existing member."
              : "These members look similar. Pick one if it is the same person."}
          </p>
        </div>
      </div>
      <ul className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)]">
        {matches.map((match) => (
          <li key={match.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[var(--color-text-primary)]">{match.displayName}</span>
                <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">{match.memberCode}</span>
                <MemberStatusBadge status={match.accessStatus} />
                <span
                  className={
                    match.phoneConflict
                      ? "rounded-full bg-[var(--color-danger-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-danger-text)]"
                      : "rounded-full bg-[var(--color-warning)]/15 px-2 py-0.5 text-[11px] font-medium text-[var(--color-warning-text)]"
                  }
                >
                  {match.matchReason}
                </span>
              </div>
              <p className="text-xs text-[var(--color-text-secondary)]">{match.phone ?? "No phone on file"}</p>
            </div>
            <Button type="button" size="sm" variant="secondary" onClick={() => onUse(match.id)}>
              {actionLabel}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
