"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useDemoStore } from "@/demo/demo-store";
import { useApiPages } from "@/shared/api/use-api-read";
import { isDemoMode } from "@/shared/config/mode";
import { formatDate, formatDateTime } from "@/shared/lib/format";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { EmptyState } from "@/shared/ui/empty-state";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { listInactiveMembers } from "../api/standing";

const VISIT_DAY_OPTIONS = [14, 30, 60] as const;
const PAGE = 100;

interface Row {
  id: string;
  memberCode: string;
  name: string;
  phone: string | null;
  endDate: string;
  lastCheckInAt: string | null;
}

/** Members with a running plan and no recent check-in (WF-47): the directory's "Not visiting" status. */
export function NotVisitingMembers({ query }: { query: string }) {
  const [days, setDays] = useState<number>(30);
  const List = isDemoMode() ? DemoRows : ServerRows;
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">Not visiting</h2>
          <p className="text-xs text-[var(--color-text-secondary)]">Active plan, no recent check-in</p>
        </div>
        <label className="flex items-center gap-2 text-xs font-medium">
          No check-in for
          <select value={days} onChange={(event) => setDays(Number(event.target.value))} className="field">
            {VISIT_DAY_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option} days
              </option>
            ))}
          </select>
        </label>
      </div>
      <List days={days} query={query} />
    </Card>
  );
}

function ServerRows({ days, query }: { days: number; query: string }) {
  const read = useApiPages(
    `members/not-visiting/${days}`,
    (api, cursor) => listInactiveMembers(api, { days, limit: PAGE, cursor }),
    "Could not load members.",
  );
  return (
    <>
      <ReadSection read={read} label="members">
        {(data) => (
          <Rows
            query={query}
            more={read.hasMore}
            rows={data.items.map((item) => ({
              id: item.memberId,
              memberCode: item.memberCode,
              name: item.memberName,
              phone: item.phone,
              endDate: item.membershipEndDate,
              lastCheckInAt: item.lastCheckInAt,
            }))}
          />
        )}
      </ReadSection>
      <LoadMore read={read} label="Load more members" />
    </>
  );
}

function DemoRows({ days, query }: { days: number; query: string }) {
  const { state, getMemberActiveMembership } = useDemoStore();
  const rows = useMemo(() => {
    const cutoff = new Date(`${state.todayGymDay}T00:00:00Z`).getTime() - days * 86_400_000;
    return state.members.flatMap<Row>((m) => {
      const plan = m.status === "active" ? getMemberActiveMembership(m.id) : null;
      if (!plan || (plan.status !== "active" && plan.status !== "frozen")) return [];
      const last = state.attendance
        .filter((a) => a.memberId === m.id)
        .reduce<string | null>((max, a) => (max && max > a.checkedInAt ? max : a.checkedInAt), null);
      if (last && new Date(last).getTime() >= cutoff) return [];
      const name = `${m.firstName} ${m.lastName}`.trim();
      return [{ id: m.id, memberCode: m.memberCode, name, phone: m.phone, endDate: plan.endDate, lastCheckInAt: last }];
    });
  }, [days, getMemberActiveMembership, state.attendance, state.members, state.todayGymDay]);
  return <Rows rows={rows} query={query} />;
}

function Rows({ rows, query, more = false }: { rows: Row[]; query: string; more?: boolean }) {
  const needle = query.trim().toLowerCase();
  const shown = rows.filter((row) => `${row.name} ${row.memberCode} ${row.phone ?? ""}`.toLowerCase().includes(needle));
  if (shown.length === 0) {
    const description = more ? "Not among the members loaded so far." : "Nothing to follow up here.";
    return <EmptyState title="No such members" description={description} />;
  }
  return (
    <div tabIndex={0} role="region" aria-label="Members not visiting" className="overflow-x-auto">
      <table className="data-table min-w-[640px]">
        <thead>
          <tr>
            {["Member", "Phone", "Last check-in"].map((title) => (
              <th key={title} scope="col">
                {title}
              </th>
            ))}
            <th scope="col" className="text-right">
              Action
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={row.id}>
              <td>
                <Link
                  href={`/members/view?id=${encodeURIComponent(row.id)}`}
                  className="font-medium text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                >
                  {row.name}
                </Link>
                <span className="ml-2 text-xs text-[var(--color-text-secondary)] tabular-nums">{row.memberCode}</span>
              </td>
              <td className="tabular-nums">{row.phone ?? "—"}</td>
              <td>
                {row.lastCheckInAt ? formatDateTime(row.lastCheckInAt) : "Never"}
                <span className="text-[var(--color-text-secondary)]"> · plan ends {formatDate(row.endDate)}</span>
              </td>
              <td className="text-right">
                <Button asChild size="sm" variant="secondary">
                  <Link href={`/members/view?id=${encodeURIComponent(row.id)}`}>View profile</Link>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
