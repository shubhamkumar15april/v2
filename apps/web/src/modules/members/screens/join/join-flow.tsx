"use client";

import React, { Suspense, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import type { ApiFetch } from "@/shared/auth/session-context";
import { useApiRead } from "@/shared/api/use-api-read";
import { getMember, type MemberDetail } from "../../api/members";

/*
 * Pages around Enroll and pay (/members/new, enroll-pay-flow.tsx). That flow saves the member, plan and payment; these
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
  /** Enroll and pay takes the member it opened with from its opening request. */
  read: (apiFetch: ApiFetch) => Promise<MemberDetail> = (api) => getMember(api, memberId),
): { member: JoinMember | null; loading: boolean; error: string | null } {
  const demo = isDemoMode();
  const { state, getMemberOutstandingMinor } = useDemoStore();
  const server = useApiRead(memberId ? `join/member/${memberId}` : null, read, "Could not load the member.");
  const serverMember = useMemo<JoinMember | null>(() => {
    const m = server.data;
    return m
      ? {
          id: m.id,
          firstName: m.firstName,
          displayName: `${m.firstName} ${m.lastName}`.trim(),
          memberCode: m.memberCode,
          phone: m.phone,
          email: m.email,
          currency: m.currency || "INR",
          outstandingMinor: m.outstandingMinor ?? 0,
        }
      : null;
  }, [server.data]);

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
  return { member: serverMember, loading: server.data === null && server.error === null, error: server.error };
}

/** Header, breadcrumbs and member line shared by the pages after Enroll and pay. */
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
    <div className="space-y-6">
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
      className="no-print rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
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

export const joinInputClass = "field w-full";
export const joinLabelClass = "mb-1 block text-xs font-medium";
