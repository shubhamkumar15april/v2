"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { getMember } from "../../api/members";

/*
 * Pages around Add member (/members/new, add-member-flow.tsx). Add member saves the member, plan and payment; these
 * pages are its next actions and the desk's dues collection: Collect payment, Invoice, Message, Account history.
 * Each takes the ids it needs in the query string (`?memberId=…&membershipId=…&invoiceId=…`), so it is a real,
 * reloadable URL and the static export keeps working (no server-only Next APIs).
 */

export const JOIN_STEPS = [
  { id: "member", label: "Member", path: "/members/new" },
  { id: "plan", label: "Plan", path: "/members/new" },
  { id: "payment", label: "Payment", path: "/enroll/payment" },
  { id: "invoice", label: "Invoice", path: "/enroll/invoice" },
  { id: "message", label: "Message", path: "/enroll/notify" },
  { id: "account", label: "Account", path: "/enroll/done" },
] as const;

export type JoinStepId = (typeof JOIN_STEPS)[number]["id"];

export interface JoinParams {
  memberId: string;
  leadId: string;
  membershipId: string;
  invoiceId: string;
  paymentId: string;
  /** Outcome of the message step, carried to the account page: queued, skipped_opt_out, deduplicated or skipped. */
  message: string;
}

const PARAM_KEYS: readonly (keyof JoinParams)[] = [
  "memberId",
  "leadId",
  "membershipId",
  "invoiceId",
  "paymentId",
  "message",
];

export function useJoinParams(): JoinParams {
  const search = useSearchParams();
  return useMemo(() => {
    const out = {} as JoinParams;
    for (const key of PARAM_KEYS) out[key] = search.get(key) ?? "";
    return out;
  }, [search]);
}

/** The URL of a step, carrying the ids gathered so far (empty values are left out). */
export function joinHref(step: JoinStepId, params: Partial<JoinParams>): string {
  const path = JOIN_STEPS.find((s) => s.id === step)?.path ?? "/members/new";
  const qs = new URLSearchParams();
  for (const key of PARAM_KEYS) {
    const value = params[key];
    if (value) qs.set(key, value);
  }
  const query = qs.toString();
  return query ? `${path}?${query}` : path;
}

export interface JoinMember {
  id: string;
  firstName: string;
  displayName: string;
  memberCode: string;
  phone: string | null;
  email: string | null;
  currency: string;
  /** Open dues across the member's invoices. */
  outstandingMinor: number;
}

/** The member the flow is for (demo store or GET /members/{id}). */
export function useJoinMember(
  memberId: string,
  reloadKey = 0,
): { member: JoinMember | null; loading: boolean; error: string | null } {
  const demo = isDemoMode();
  const { authenticated, apiFetch, branchId } = useSession();
  const { state, getMemberOutstandingMinor } = useDemoStore();
  const [server, setServer] = useState<{ id: string; member: JoinMember | null; error: string | null } | null>(null);

  useEffect(() => {
    if (demo || !authenticated || !memberId) return;
    let active = true;
    getMember(apiFetch, memberId)
      .then((m) => {
        if (!active) return;
        setServer({
          id: memberId,
          error: null,
          member: {
            id: m.id,
            firstName: m.firstName,
            displayName: `${m.firstName} ${m.lastName}`.trim(),
            memberCode: m.memberCode,
            phone: m.phone,
            email: m.email,
            currency: m.currency || "INR",
            outstandingMinor: m.outstandingMinor ?? 0,
          },
        });
      })
      .catch((err: unknown) => {
        if (active)
          setServer({
            id: memberId,
            member: null,
            error: err instanceof ApiProblemError ? err.message : "Could not load the member.",
          });
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, memberId, reloadKey]);

  const demoMember = useMemo<JoinMember | null>(() => {
    if (!demo || !memberId) return null;
    const m = state.members.find((x) => x.id === memberId);
    return m
      ? {
          id: m.id,
          firstName: m.firstName,
          displayName: `${m.firstName} ${m.lastName}`.trim(),
          memberCode: m.memberCode,
          phone: m.phone,
          email: m.email,
          currency: state.branch.currency,
          outstandingMinor: getMemberOutstandingMinor(m.id),
        }
      : null;
  }, [demo, getMemberOutstandingMinor, memberId, state.branch.currency, state.members]);

  if (!memberId) return { member: null, loading: false, error: null };
  if (demo) return { member: demoMember, loading: false, error: demoMember ? null : "Member not found." };
  const current = server?.id === memberId ? server : null;
  return { member: current?.member ?? null, loading: !current, error: current?.error ?? null };
}

/** Header, breadcrumbs and member line shared by the pages after Add member. */
export function JoinFrame({
  params,
  title,
  subtitle,
  member,
  status,
  actions,
  children,
}: {
  /** Which page this is (kept for callers; the pages no longer show a step bar). */
  step: JoinStepId;
  params: JoinParams;
  title: string;
  subtitle?: string;
  member?: JoinMember | null;
  status?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-5">
      <PageHeader
        title={title}
        subtitle={subtitle}
        status={status}
        actions={actions}
        breadcrumbs={[
          { label: "Members", href: "/members" },
          ...(params.leadId
            ? [
                {
                  // A converted lead becomes the member, so the member's name is the lead's name.
                  label: member?.displayName ? `Lead: ${member.displayName}` : "Lead",
                  href: `/leads/view?id=${encodeURIComponent(params.leadId)}`,
                },
              ]
            : []),
          ...(member && params.memberId
            ? [{ label: member.displayName, href: `/members/view?id=${encodeURIComponent(params.memberId)}` }]
            : []),
          { label: title },
        ]}
      />
      {member ? (
        <p className="no-print text-sm text-[var(--color-text-secondary)]">
          Member: <strong className="text-[var(--color-text-primary)]">{member.displayName}</strong>
          {member.memberCode ? <span className="tabular-nums"> · {member.memberCode}</span> : null}
        </p>
      ) : null}
      {children}
    </div>
  );
}

export function JoinAlert({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className="no-print rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm font-medium text-[var(--color-danger-text)]"
    >
      {children}
    </p>
  );
}

export function JoinLoading({ label }: { label: string }) {
  return (
    <p role="status" className="text-sm text-[var(--color-text-secondary)]">
      {label}
    </p>
  );
}

/** useSearchParams needs a Suspense boundary in a static export. */
export function JoinSuspense({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<JoinLoading label="Loading enrollment..." />}>{children}</Suspense>;
}

export const joinInputClass =
  "min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm";
export const joinLabelClass = "mb-1 block text-xs font-medium";

export function toMajor(minor: number): string {
  return (minor / 100).toFixed(2).replace(/\.00$/, "");
}
