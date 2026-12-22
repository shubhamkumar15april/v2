"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Search, ShieldAlert, UserPlus } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { MemberStatusBadge } from "./member-status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { createMember as createServerMember, listMembers, type MemberListItem } from "../api/members";
import { RequiredMark } from "@/shared/ui/required-mark";
import { createLead } from "@/modules/leads";

interface DuplicateCandidate {
  id: string;
  memberCode: string;
  displayName: string;
  phone: string | null;
  accessStatus: string;
  matchReason: string;
  phoneConflict: boolean;
}

/** What the Member details step collects. Nothing is saved until the flow's Review step. */
export interface MemberDraft {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  notes: string;
  allowDuplicatePhone: boolean;
  duplicatePhoneReason: string;
}

export interface MemberAddWorkspaceProps {
  /**
   * Step mode (the Add member flow): the form saves nothing and hands the checked details to the next step. Leads
   * still save from here, because a lead is not a member.
   */
  onContinue?: (draft: MemberDraft) => void;
  /** Values to start from, when the flow comes back to this step. */
  draft?: MemberDraft | null;
  /** Step mode: the label of the button that continues ("Next: Membership"). */
  continueLabel?: string;
  /** Step mode: told when the form switches between Member and Lead, so the flow can hide its step bar. */
  onKindChange?: (kind: "member" | "lead") => void;
  /** `next` is the button the desk pressed: enroll the new member straight away, or just save the profile. */
  onCreated?: (member: { id: string; memberCode: string; displayName: string }, next: "enroll" | "profile") => void;
  onSelectExisting?: (memberId: string, action: "account" | "enroll") => void;
  onCancel?: () => void;
  /** Open the form on Lead (an enquiry that has not joined yet) instead of Member. Leads are server mode only. */
  initialKind?: "member" | "lead";
  /** Called after a lead is saved. Without it the form goes to the leads pipeline. */
  /** Called with the Leads page address that shows "Lead saved". */
  onLeadCreated?: (savedHref: string) => void;
}

function normalizeDigits(raw: string): string {
  return raw.replace(/\D+/g, "");
}

export function MemberAddWorkspace({
  onContinue,
  draft,
  continueLabel = "Next",
  onKindChange,
  onCreated,
  onSelectExisting,
  onCancel,
  initialKind = "member",
  onLeadCreated,
}: MemberAddWorkspaceProps) {
  const router = useRouter();
  const demo = isDemoMode();
  const { state: demoState, createMember, getDerivedMemberStatus } = useDemoStore();
  const { user, authenticated, branchId, apiFetch } = useSession();

  const [firstName, setFirstName] = useState(draft?.firstName ?? "");
  const [lastName, setLastName] = useState(draft?.lastName ?? "");
  const [phone, setPhone] = useState(draft?.phone ?? "");
  const [email, setEmail] = useState(draft?.email ?? "");
  const [notes, setNotes] = useState(draft?.notes ?? "");
  const [kind, setKind] = useState<"member" | "lead">(initialKind);
  const leadMode = !demo && kind === "lead";
  const [leadSource, setLeadSource] = useState("walk_in");
  const [followUpOn, setFollowUpOn] = useState("");
  const [allowDuplicatePhone, setAllowDuplicatePhone] = useState(draft?.allowDuplicatePhone ?? false);
  const [duplicatePhoneReason, setDuplicatePhoneReason] = useState(draft?.duplicatePhoneReason ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [serverMatches, setServerMatches] = useState<DuplicateCandidate[]>([]);
  const [checkingDupes, setCheckingDupes] = useState(false);

  const typedFullName = `${firstName} ${lastName}`.trim();
  const typedPhone = phone.trim();
  const typedEmail = email.trim();
  const typedDigits = normalizeDigits(typedPhone);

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
      setCheckingDupes(true);
      try {
        const terms = new Set<string>();
        if (typedFullName.length >= 1) terms.add(typedFullName);
        if (firstName.trim().length >= 2 && lastName.trim().length >= 1) terms.add(firstName.trim());
        if (typedDigits.length >= 4) terms.add(typedDigits.slice(-10));
        else if (typedPhone.length >= 3) terms.add(typedPhone);
        if (typedEmail.length >= 3) terms.add(typedEmail);

        const responses = await Promise.all(
          Array.from(terms)
            .slice(0, 3)
            .map((q) =>
              listMembers(apiFetch, { q, limit: 6 }).catch(() => ({ items: [] as MemberListItem[], nextCursor: null })),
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
      } finally {
        if (active) setCheckingDupes(false);
      }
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
    typedDigits,
    typedEmail,
    typedFullName,
    typedPhone,
  ]);

  const matches = demo ? demoMatches : hasAnyDraftInput ? serverMatches : [];
  const hasPhoneConflict = matches.some((m) => m.phoneConflict);

  const saveLead = async () => {
    if (!phone.trim()) {
      setError("Mobile number is required.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const lead = await createLead(apiFetch, {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone.trim(),
        email: email.trim() || null,
        source: leadSource,
        followUpOn: followUpOn || null,
      });
      const savedHref = `/leads?created=${encodeURIComponent(lead.id)}`;
      if (onLeadCreated) onLeadCreated(savedHref);
      else router.push(savedHref);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create lead.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (leadMode) {
      await saveLead();
      return;
    }
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const next: "enroll" | "profile" = submitter?.getAttribute("value") === "profile" ? "profile" : "enroll";
    const goTo = (id: string) =>
      router.push(next === "enroll" ? `/members/new?memberId=${encodeURIComponent(id)}` : `/members/view?id=${id}`);
    if (!phone.trim() || !email.trim()) {
      setError("Mobile number and email are required.");
      return;
    }
    setError(null);

    if (!firstName.trim() || !lastName.trim()) {
      setError("First and last name cannot be blank.");
      return;
    }

    if (onContinue) {
      onContinue({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        notes: notes.trim(),
        allowDuplicatePhone: !demo && allowDuplicatePhone,
        duplicatePhoneReason: !demo && allowDuplicatePhone ? duplicatePhoneReason.trim() : "",
      });
      return;
    }

    if (demo) {
      const res = createMember({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        notes: notes.trim() || null,
      });
      if (!res.ok || !res.data) {
        setError(res.error ?? "Failed to create member.");
        return;
      }
      if (onCreated) {
        onCreated(
          {
            id: res.data.id,
            memberCode: res.data.memberCode,
            displayName: `${res.data.firstName} ${res.data.lastName}`.trim(),
          },
          next,
        );
      } else {
        goTo(res.data.id);
      }
      return;
    }

    setSubmitting(true);
    try {
      const data = await createServerMember(apiFetch, {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        notes: notes.trim() || null,
        legacyReference: null,
        allowDuplicatePhone,
        duplicatePhoneReason: allowDuplicatePhone ? duplicatePhoneReason.trim() : null,
      });
      if (onCreated) {
        onCreated(
          {
            id: data.id,
            memberCode: data.memberCode ?? "",
            displayName: `${firstName.trim()} ${lastName.trim()}`,
          },
          next,
        );
      } else {
        goTo(data.id);
      }
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create member.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
              <UserPlus className="h-4 w-4" aria-hidden="true" />
            </span>
            <CardTitle>{leadMode ? "Lead details" : "Member details"}</CardTitle>
          </div>
          {!demo ? (
            <div
              role="group"
              aria-label="Record type"
              className="inline-flex rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-0.5 text-xs font-semibold"
            >
              {(
                [
                  ["member", "Member"],
                  ["lead", "Lead (enquiry)"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={kind === value}
                  onClick={() => {
                    setKind(value);
                    setError(null);
                    onKindChange?.(value);
                  }}
                  className={
                    kind === value
                      ? "min-h-8 rounded-lg bg-[var(--color-bg-surface)] px-3 text-[var(--color-text-primary)] shadow-sm"
                      : "min-h-8 rounded-lg px-3 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="first-name" className="mb-1 block text-sm font-medium">
                First name
                <RequiredMark />
              </label>
              <input
                id="first-name"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="e.g. Rohan"
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="last-name" className="mb-1 block text-sm font-medium">
                Last name
                <RequiredMark />
              </label>
              <input
                id="last-name"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="e.g. Sharma"
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="phone" className="mb-1 block text-sm font-medium">
                Mobile number
                <RequiredMark />
              </label>
              <input
                id="phone"
                type="tel"
                required
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919000000099"
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="email" className="mb-1 block text-sm font-medium">
                Email
                {leadMode ? null : <RequiredMark />}
              </label>
              <input
                id="email"
                type="email"
                required={!leadMode}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
          </div>

          {leadMode ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="lead-source" className="mb-1 block text-sm font-medium">
                  Source
                </label>
                <select
                  id="lead-source"
                  value={leadSource}
                  onChange={(e) => setLeadSource(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm"
                >
                  <option value="walk_in">Walk-in</option>
                  <option value="web">Web</option>
                  <option value="referral">Referral</option>
                  <option value="instagram">Instagram</option>
                </select>
              </div>
              <div>
                <label htmlFor="lead-follow-up" className="mb-1 block text-sm font-medium">
                  Follow-up date
                </label>
                <input
                  id="lead-follow-up"
                  type="date"
                  value={followUpOn}
                  onChange={(e) => setFollowUpOn(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
            </div>
          ) : (
            <div>
              <label htmlFor="notes" className="mb-1 block text-sm font-medium">
                Notes
              </label>
              <textarea
                id="notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Goals, health note, emergency contact, or referral..."
                className="w-full rounded-md border border-[var(--color-border)] p-3 text-sm"
              />
            </div>
          )}

          {!demo && !leadMode && user?.role === "owner" && (hasPhoneConflict || allowDuplicatePhone) ? (
            <div className="space-y-2 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs">
              <label className="inline-flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={allowDuplicatePhone}
                  onChange={(e) => setAllowDuplicatePhone(e.target.checked)}
                />
                <span>Owner override: allow duplicate branch phone number</span>
              </label>
              {allowDuplicatePhone ? (
                <input
                  aria-label="Duplicate phone override reason"
                  required
                  placeholder="Required reason (e.g. family shared number)..."
                  value={duplicatePhoneReason}
                  onChange={(e) => setDuplicatePhoneReason(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              ) : null}
            </div>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs font-medium text-[var(--color-danger-text)]"
            >
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              allowOffline
              onClick={() => (onCancel ? onCancel() : router.push("/members"))}
            >
              Cancel
            </Button>
            {leadMode ? (
              <Button type="submit" disabled={submitting}>
                {submitting ? "Saving..." : "Save lead"}
              </Button>
            ) : onContinue ? (
              <Button type="submit">{continueLabel}</Button>
            ) : (
              <>
                <Button type="submit" variant="secondary" name="next" value="profile" disabled={submitting}>
                  Create member
                </Button>
                <Button type="submit" name="next" value="enroll" disabled={submitting}>
                  {submitting ? "Creating..." : "Create & enroll"}
                </Button>
              </>
            )}
          </div>
        </form>
      </Card>

      {/* Possible duplicates: shown only when the typed name, phone or email matches an existing member */}
      {matches.length > 0 ? (
        <Card
          aria-live="polite"
          className={
            hasPhoneConflict ? "space-y-3 border-[var(--color-warning)]/60 bg-[var(--color-warning)]/5" : "space-y-3"
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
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
                  <Search className="h-4 w-4" aria-hidden="true" />
                )}
              </span>
              <div>
                <CardTitle className="text-sm">Live duplication check</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {typedFullName ? (
                    <>
                      Draft name: <strong className="text-[var(--color-text-primary)]">{typedFullName}</strong>
                      {typedPhone ? ` · ${typedPhone}` : ""}
                    </>
                  ) : typedPhone ? (
                    <>
                      Draft contact: <strong className="text-[var(--color-text-primary)]">{typedPhone}</strong>
                    </>
                  ) : (
                    "Start typing a member name, phone, or email above to screen existing profiles."
                  )}
                </p>
              </div>
            </div>
            {checkingDupes ? (
              <span className="text-xs font-medium text-[var(--color-text-secondary)]">Checking branch records…</span>
            ) : hasAnyDraftInput ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-0.5 text-xs font-medium">
                {matches.length > 0 ? (
                  <>
                    <AlertTriangle className="h-3.5 w-3.5 text-[var(--color-warning-text)]" aria-hidden="true" />
                    <span>
                      {matches.length} possible duplicate{matches.length === 1 ? "" : "s"}
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--color-success-text)]" aria-hidden="true" />
                    <span>No duplicate found</span>
                  </>
                )}
              </span>
            ) : null}
          </div>

          {hasAnyDraftInput ? (
            matches.length > 0 ? (
              <div className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)]">
                {matches.map((match) => (
                  <div key={match.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[var(--color-text-primary)]">{match.displayName}</span>
                        <span className="font-mono text-xs text-[var(--color-text-secondary)]">{match.memberCode}</span>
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
                    <div className="flex flex-wrap items-center gap-2">
                      {onSelectExisting ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => onSelectExisting(match.id, "account")}
                          >
                            View account
                          </Button>
                          <Button type="button" size="sm" onClick={() => onSelectExisting(match.id, "enroll")}>
                            Enroll existing
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button asChild size="sm" variant="secondary">
                            <Link href={`/members/view?id=${match.id}`}>View account</Link>
                          </Button>
                          <Button asChild size="sm">
                            <Link href={`/members/new?memberId=${encodeURIComponent(match.id)}`}>Enroll existing</Link>
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : !checkingDupes ? (
              <p className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3.5 py-2.5 text-xs text-[var(--color-text-secondary)]">
                No existing members matched <strong>{typedFullName || typedPhone || typedEmail}</strong>. You can safely
                register this member.
              </p>
            ) : null
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
