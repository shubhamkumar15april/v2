"use client";

import React, { useEffect, useState } from "react";
import { WithQueryId } from "@/shared/routing/query-id";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { getMemberHistory } from "../api/members";
import { formatStatus, formatDate } from "@/shared/lib/format";
import { Notice } from "@/shared/ui/notice";
import { membershipEventDetail } from "../lib/membership-event";
import { StatusBadge, type ForgeStatusTone } from "@/shared/ui/status-badge";

interface ServerHistoryResponse {
  memberships: { id: string; planName: string; startDate: string; endDate: string; status: string }[];
  events: { id: string; membershipId: string; type: string; occurredOn: string; payloadJson: string }[];
}

const STATUS_TONE: Record<string, ForgeStatusTone> = {
  active: "active",
  frozen: "warning",
  scheduled: "scheduled",
  expired: "neutral",
  cancelled: "danger",
};

function MembershipLine({
  planName,
  startDate,
  endDate,
  status,
}: {
  planName?: string;
  startDate: string;
  endDate: string;
  status: string;
}) {
  return (
    <>
      <span className="min-w-0">
        {planName ? <span className="block font-medium">{planName}</span> : null}
        <span className="text-[var(--color-text-secondary)] tabular-nums">
          {formatDate(startDate)} to {formatDate(endDate)}
        </span>
      </span>
      <StatusBadge tone={STATUS_TONE[status] ?? "neutral"} label={formatStatus(status)} />
    </>
  );
}

function ServerMemberHistoryView({ id }: { id: string }) {
  const { authenticated, apiFetch } = useSession();
  const [history, setHistory] = useState<ServerHistoryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void getMemberHistory(apiFetch, id)
      .then((data) => {
        if (active) setHistory(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load history.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Membership & event history"
        subtitle="Every membership this member has had, and each change to it"
        backHref={`/members/view?id=${id}`}
        backLabel="Member profile"
      />
      {error ? <Notice tone="error">{error}</Notice> : null}

      <Card>
        <CardTitle>Memberships</CardTitle>
        {!history || history.memberships.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            {history ? "No memberships recorded." : error ? "—" : "Loading memberships…"}
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
            {history.memberships.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <MembershipLine {...m} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardTitle>Changes</CardTitle>
        {!history || history.events.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            {history ? "No changes recorded yet." : error ? "—" : "Loading events…"}
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
            {history.events.map((ev) => (
              <li key={ev.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <span>
                  <strong className="font-medium">{formatStatus(ev.type)}</strong>{" "}
                  <span className="text-xs text-[var(--color-text-secondary)]">
                    {membershipEventDetail(ev.payloadJson)}
                  </span>
                </span>
                <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                  {formatDate(ev.occurredOn)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function DemoMemberHistoryView({ id }: { id: string }) {
  const { state } = useDemoStore();
  const member = state.members.find((m) => m.id === id);
  const memberships = state.memberships.filter((m) => m.memberId === id);
  const events = state.membershipEvents.filter((e) => memberships.some((m) => m.id === e.membershipId));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Membership & event history"
        subtitle={member ? `${member.firstName} ${member.lastName} (${member.memberCode})` : id}
        breadcrumbs={[
          { label: "Members", href: "/members" },
          {
            label: member ? `${member.firstName} ${member.lastName}` : "Member",
            href: `/members/view?id=${encodeURIComponent(id)}`,
          },
          { label: "History" },
        ]}
      />

      <Card>
        <CardTitle>Memberships</CardTitle>
        {memberships.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No memberships recorded.</p>
        ) : (
          <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
            {memberships.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <MembershipLine {...m} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardTitle>Changes</CardTitle>
        {events.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No changes recorded yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
            {events.map((ev) => (
              <li key={ev.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <span>
                  <strong className="font-medium">{formatStatus(ev.type)}</strong>{" "}
                  <span className="text-xs text-[var(--color-text-secondary)]">{ev.detail}</span>
                </span>
                <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                  {formatDate(ev.occurredOn)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export default function MemberHistoryScreen() {
  return <WithQueryId>{(id) => <MemberHistoryView id={id} />}</WithQueryId>;
}

function MemberHistoryView({ id }: { id: string }) {
  return isDemoMode() ? <DemoMemberHistoryView id={id} /> : <ServerMemberHistoryView id={id} />;
}
