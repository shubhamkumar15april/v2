"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { SummaryCard } from "@/shared/ui/summary-card";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { MEMBERS_MENU, SecondaryLayout } from "@/shared/navigation";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate, formatDateTime } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { MemberStatusBadge } from "../components/member-status-badge";
import { listMembers } from "../api/members";
import { listInactiveMembers } from "../api/standing";
import { joinHref } from "./join/join-flow";

/*
 * /members/inactive: members whose plan is not active (expired, frozen, or no plan at all, which includes members whose
 * only plans were cancelled), plus active members who stopped visiting (WF-47, GET /members/inactive). Each row has
 * the quick action that fits: renew an expired plan, re-enroll through the join flow, or open the profile.
 */

type TabId = "expired" | "frozen" | "none" | "not_visiting";

const TABS: readonly { id: TabId; label: string; description: string }[] = [
  { id: "expired", label: "Expired", description: "Plan ended and not renewed" },
  { id: "frozen", label: "Frozen", description: "Plan on hold" },
  { id: "none", label: "No plan", description: "Never enrolled, or plan cancelled" },
  { id: "not_visiting", label: "Not visiting", description: "Active plan, no recent check-in" },
];

const PAGE = 100;
const VISIT_DAY_OPTIONS = [14, 30, 60] as const;

interface Group {
  rows: Row[];
  more: boolean;
  error: string | null;
}

interface Row {
  id: string;
  memberCode: string;
  name: string;
  phone: string | null;
  status: string;
  /** Not-visiting tab: plan end date and last check-in. */
  endDate?: string;
  lastCheckInAt?: string | null;
}

function InactiveMembersContent() {
  const demo = isDemoMode();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { authenticated, apiFetch, branchId } = useSession();
  const { state, getDerivedMemberStatus, getMemberActiveMembership } = useDemoStore();
  const rawTab = search.get("tab") as TabId | null;
  const tab: TabId = rawTab && TABS.some((t) => t.id === rawTab) ? rawTab : "expired";
  const [days, setDays] = useState<number>(30);
  const [server, setServer] = useState<{ key: string; groups: Record<TabId, Group> } | null>(null);
  const key = `${days}:${branchId ?? ""}`;

  // All four groups load together (four reads, in parallel) so every summary card shows a real count.
  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const fail = (err: unknown): Group => ({
      rows: [],
      more: false,
      error: err instanceof ApiProblemError ? err.message : "Could not load members.",
    });
    const byStatus = (status: "expired" | "frozen" | "none") =>
      listMembers(apiFetch, { status, limit: PAGE }).then(
        (res): Group => ({
          more: res.nextCursor != null,
          error: null,
          rows: res.items.map<Row>((m) => ({
            id: m.id,
            memberCode: m.memberCode,
            name: m.displayName,
            phone: m.phone,
            status: m.accessStatus,
          })),
        }),
        fail,
      );
    const notVisiting = listInactiveMembers(apiFetch, days).then(
      (res): Group => ({
        more: false,
        error: null,
        rows: res.items.map<Row>((i) => ({
          id: i.memberId,
          memberCode: i.memberCode,
          name: i.memberName,
          phone: i.phone,
          status: "active",
          endDate: i.membershipEndDate,
          lastCheckInAt: i.lastCheckInAt,
        })),
      }),
      fail,
    );
    void Promise.all([byStatus("expired"), byStatus("frozen"), byStatus("none"), notVisiting]).then(
      ([expired, frozen, none, notVisitingGroup]) => {
        if (active) setServer({ key, groups: { expired, frozen, none, not_visiting: notVisitingGroup } });
      },
    );
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, days, demo, key]);

  const demoRows = useMemo(() => {
    if (!demo) return null;
    const visible = state.members.filter((m) => m.status !== "anonymized");
    const byStatus = (status: string) =>
      visible
        .filter((m) => getDerivedMemberStatus(m.id) === status)
        .map<Row>((m) => ({
          id: m.id,
          memberCode: m.memberCode,
          name: `${m.firstName} ${m.lastName}`.trim(),
          phone: m.phone,
          status,
        }));
    const cutoff = new Date(`${state.todayGymDay}T00:00:00Z`).getTime() - days * 86_400_000;
    const notVisiting = visible.flatMap<Row>((m) => {
      const ms = getMemberActiveMembership(m.id);
      if (!ms || (ms.status !== "active" && ms.status !== "frozen")) return [];
      const last = state.attendance
        .filter((a) => a.memberId === m.id)
        .reduce<string | null>((max, a) => (max && max > a.checkedInAt ? max : a.checkedInAt), null);
      if (last && new Date(last).getTime() >= cutoff) return [];
      return [
        {
          id: m.id,
          memberCode: m.memberCode,
          name: `${m.firstName} ${m.lastName}`.trim(),
          phone: m.phone,
          status: getDerivedMemberStatus(m.id),
          endDate: ms.endDate,
          lastCheckInAt: last,
        },
      ];
    });
    return {
      expired: byStatus("expired"),
      frozen: byStatus("frozen"),
      none: byStatus("none"),
      not_visiting: notVisiting,
    };
  }, [
    demo,
    days,
    getDerivedMemberStatus,
    getMemberActiveMembership,
    state.attendance,
    state.members,
    state.todayGymDay,
  ]);

  const groups: Record<TabId, Group> | null = demo
    ? demoRows && {
        expired: { rows: demoRows.expired, more: false, error: null },
        frozen: { rows: demoRows.frozen, more: false, error: null },
        none: { rows: demoRows.none, more: false, error: null },
        not_visiting: { rows: demoRows.not_visiting, more: false, error: null },
      }
    : server?.key === key
      ? server.groups
      : null;
  const current = groups?.[tab] ?? null;
  const tabCount = (id: TabId) => {
    const g = groups?.[id];
    return g ? `${g.rows.length}${g.more ? "+" : ""}` : "—";
  };
  const selectTab = (id: TabId) =>
    router.replace(id === "expired" ? pathname : `${pathname}?tab=${id}`, { scroll: false });
  const tabInfo = TABS.find((t) => t.id === tab) ?? TABS[0]!;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Inactive members"
        subtitle="Members without an active plan, and active members who stopped visiting."
        breadcrumbs={[{ label: "Members", href: "/members" }, { label: "Inactive members" }]}
      />

      <SecondaryLayout menu={MEMBERS_MENU} basePath="/members" filterLabel="Filter member tools">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" role="tablist" aria-label="Inactive member groups">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => selectTab(t.id)}
              className={cn(
                "rounded-2xl text-left outline-offset-2",
                tab === t.id && "ring-2 ring-[var(--color-accent)]",
              )}
            >
              <SummaryCard
                label={t.label}
                value={tabCount(t.id)}
                hint={t.description}
                tone={t.id === "expired" ? "danger" : t.id === "none" ? "neutral" : "warning"}
              />
            </button>
          ))}
        </div>

        <Card className="space-y-4" role="tabpanel" aria-label={tabInfo.label}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">{tabInfo.label}</h2>
              <p className="text-xs text-[var(--color-text-secondary)]">{tabInfo.description}</p>
            </div>
            {tab === "not_visiting" ? (
              <label className="flex items-center gap-2 text-xs font-medium">
                No check-in for
                <select
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="min-h-9 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm"
                >
                  {VISIT_DAY_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      {d} days
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>

          {current?.error ? (
            <p
              role="alert"
              className="rounded-lg bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
            >
              {current.error}
            </p>
          ) : null}

          {!current ? (
            <p role="status" className="text-sm text-[var(--color-text-secondary)]">
              Loading members...
            </p>
          ) : current.rows.length === 0 ? (
            <EmptyState title={`No ${tabInfo.label.toLowerCase()} members`} description="Nothing to follow up here." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-xs text-[var(--color-text-secondary)]">
                  <tr className="border-b border-[var(--color-border)]">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Member
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Phone
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {tab === "not_visiting" ? "Last check-in" : "Status"}
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {current.rows.map((row) => (
                    <tr key={row.id} className="border-b border-[var(--color-border)] last:border-0">
                      <td className="py-2.5 pr-3">
                        <Link
                          href={`/members/view?id=${encodeURIComponent(row.id)}`}
                          className="font-medium text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                        >
                          {row.name}
                        </Link>
                        <span className="ml-2 text-xs text-[var(--color-text-secondary)] tabular-nums">
                          {row.memberCode}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">{row.phone ?? "—"}</td>
                      <td className="py-2.5 pr-3">
                        {tab === "not_visiting" ? (
                          <span className="text-xs">
                            {row.lastCheckInAt ? formatDateTime(row.lastCheckInAt) : "Never"}
                            {row.endDate ? (
                              <span className="text-[var(--color-text-secondary)]">
                                {" "}
                                · plan ends {formatDate(row.endDate)}
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <MemberStatusBadge status={row.status} />
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="flex flex-wrap justify-end gap-2">
                          {tab === "expired" ? (
                            <Button asChild size="sm" variant="secondary">
                              <Link href={`/members/view?id=${encodeURIComponent(row.id)}#renew`}>Renew</Link>
                            </Button>
                          ) : null}
                          {tab === "expired" || tab === "none" ? (
                            <Button asChild size="sm">
                              <Link href={joinHref("plan", { memberId: row.id })}>Re-enroll</Link>
                            </Button>
                          ) : (
                            <Button asChild size="sm" variant="secondary">
                              <Link href={`/members/view?id=${encodeURIComponent(row.id)}`}>View profile</Link>
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {current.more ? (
                <p className="mt-3 text-xs text-[var(--color-text-secondary)]">
                  Showing the first {PAGE}. Use the member directory&apos;s status filter to page through the rest.
                </p>
              ) : null}
            </div>
          )}
        </Card>
      </SecondaryLayout>
    </div>
  );
}

export default function InactiveMembersScreen() {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading...</p>}>
      <InactiveMembersContent />
    </Suspense>
  );
}
