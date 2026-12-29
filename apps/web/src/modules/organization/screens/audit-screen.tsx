"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { listAuditEvents, type AuditEvent } from "../api/settings";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { formatDateTime, formatMoneyMinor, formatStatus } from "@/shared/lib/format";
import { DemoData } from "@/shared/auth/demo-data";
import { Notice } from "@/shared/ui/notice";
import { TableRegion } from "@/shared/ui/table-region";
import { ListFooter } from "@/shared/ui/list-footer";
import { NoMatches } from "@/shared/ui/empty-state";
import { FilterBar, SearchField, FilterSelect } from "@/shared/ui/filter-bar";
import { SkeletonRows } from "@/shared/ui/skeleton";

type AuditRow = AuditEvent;

/** "payment.recorded" or "amountMinor" as words: "Payment recorded", "Amount". */
function words(key: string): string {
  const text = key
    .replace(/Minor$/, "")
    .replace(/[._]/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function renderMetadataEntries(raw: string, currency: string) {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length === 0) return <span className="text-[var(--color-text-secondary)]">—</span>;
      return (
        <div className="flex flex-wrap gap-1.5">
          {entries.map(([k, v]) => (
            <span
              key={k}
              className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--color-text-secondary)]"
            >
              <span className="font-medium text-[var(--color-text-primary)]">{words(k)}:</span>{" "}
              {k.endsWith("Minor") && typeof v === "number" ? formatMoneyMinor(v, currency) : String(v ?? "—")}
            </span>
          ))}
        </div>
      );
    }
  } catch {
    // fallback below
  }
  return <span className="font-mono text-xs text-[var(--color-text-secondary)]">{raw || "—"}</span>;
}

function AuditView() {
  const { authenticated, apiFetch, branches } = useSession();
  const timeZone = useBranchTimeZone();
  const { currency } = useBranchProfile();
  const { prefs } = useCustomization();
  const audView = prefs.views.audit;
  const [items, setItems] = useState<AuditRow[]>([]);
  /** The first answer is in; until then nothing may be called empty. */
  const [loaded, setLoaded] = useState(false);
  const [manualEntityFilter, setManualEntityFilter] = useState<string | null>(null);
  const entityFilter = manualEntityFilter ?? (audView.defaultFilter === "all" ? "" : audView.defaultFilter);
  const [everywhere, setEverywhere] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = async (cursor?: string | null) => {
    try {
      const data = await listAuditEvents(apiFetch, {
        entity: entityFilter,
        q: debouncedSearch,
        everywhere,
        cursor,
        limit: audView.pageSize,
      });
      setItems((prev) => (cursor ? [...prev, ...data.items] : data.items));
      setNextCursor(data.nextCursor);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load audit log.");
    }
  };

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void listAuditEvents(apiFetch, {
      entity: entityFilter,
      q: debouncedSearch,
      everywhere,
      limit: audView.pageSize,
    })
      .then((data) => {
        if (!active) return;
        setItems(data.items);
        setLoaded(true);
        setNextCursor(data.nextCursor);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Audit log requires Owner role.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, audView.pageSize, authenticated, debouncedSearch, entityFilter, everywhere]);

  const clearFilters = () => {
    setSearchQuery("");
    setManualEntityFilter("");
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Audit log" subtitle="Who did what and when (no personal or health data)" />

      <Notice tone="error">{error}</Notice>

      <Card className="space-y-4">
        <FilterBar
          active={Boolean(searchQuery || entityFilter)}
          onClear={clearFilters}
          view={
            <ViewCustomizer
              sectionKey="audit"
              title="Audit log"
              columns={[
                { id: "actor", label: "Who" },
                { id: "entity", label: "Entity reference" },
                { id: "metadata", label: "Details" },
              ]}
              filterOptions={[
                { value: "all", label: "All entities" },
                { value: "branch", label: "branch" },
                { value: "user", label: "user" },
                { value: "member", label: "member" },
                { value: "membership", label: "membership" },
                { value: "payment", label: "payment" },
                { value: "refund", label: "refund" },
                { value: "invoice", label: "invoice" },
                { value: "attendance", label: "attendance" },
                { value: "booking", label: "booking" },
                { value: "health_record", label: "health data views" },
              ]}
              onApplyFilter={(f) => setManualEntityFilter(f === "all" ? "" : f)}
            />
          }
        >
          <SearchField
            label="Search audit events"
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search action, entity ID, metadata…"
            className="sm:max-w-80"
          />
          <FilterSelect label="Show" value={entityFilter} onChange={setManualEntityFilter}>
            <option value="">All entities</option>
            <option value="branch">branch</option>
            <option value="user">user</option>
            <option value="member">member</option>
            <option value="membership">membership</option>
            <option value="payment">payment</option>
            <option value="refund">refund</option>
            <option value="invoice">invoice</option>
            <option value="attendance">attendance</option>
            <option value="booking">booking</option>
            <option value="health_record">health data views</option>
          </FilterSelect>
          {branches.length > 1 ? (
            <FilterSelect
              label="Branch"
              value={everywhere ? "all" : ""}
              onChange={(value) => setEverywhere(value === "all")}
            >
              <option value="">This branch</option>
              <option value="all">All my branches</option>
            </FilterSelect>
          ) : null}
        </FilterBar>
        {!loaded ? (
          error ? null : (
            <SkeletonRows label="audit entries" />
          )
        ) : items.length === 0 ? (
          <NoMatches what="audit entries" active={Boolean(searchQuery || entityFilter)} onClear={clearFilters} />
        ) : (
          <TableRegion label="Audit log table">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Occurred</th>
                  {!audView.hiddenColumns.includes("actor") ? <th>Who</th> : null}
                  <th>Action</th>
                  {!audView.hiddenColumns.includes("entity") ? <th>Entity</th> : null}
                  {!audView.hiddenColumns.includes("metadata") ? <th>Details</th> : null}
                </tr>
              </thead>
              <tbody>
                {items.map((row) => {
                  const pad = audView.density === "compact" ? "py-1.5" : "";
                  return (
                    <tr key={row.id} className="stack-row">
                      <td className={cn("cell-figure whitespace-nowrap", pad)}>
                        {formatDateTime(row.occurredAt, timeZone)}
                        {everywhere ? (
                          <p className="text-xs text-[var(--color-text-secondary)]">{row.branchName}</p>
                        ) : null}
                      </td>
                      {!audView.hiddenColumns.includes("actor") ? (
                        <td className={cn("cell-detail", pad)}>
                          {row.actorName ? <p>{row.actorName}</p> : null}
                          <p
                            className={cn("capitalize", row.actorName && "text-xs text-[var(--color-text-secondary)]")}
                          >
                            {row.actorRole}
                          </p>
                          {row.ipAddress ? (
                            <p className="text-xs text-[var(--color-text-secondary)] tabular-nums">{row.ipAddress}</p>
                          ) : null}
                        </td>
                      ) : null}
                      <td className={cn("cell-lead font-medium", pad)}>{words(row.action)}</td>
                      {!audView.hiddenColumns.includes("entity") ? (
                        <td className={cn("cell-state", pad)}>
                          {row.entityType === "health_record" ? (
                            <Link href={`/members/view?id=${encodeURIComponent(row.entityId)}`} className="underline">
                              Member&apos;s health data
                            </Link>
                          ) : (
                            <>
                              <p>{formatStatus(row.entityType)}</p>
                              <p className="text-xs text-[var(--color-text-secondary)] tabular-nums">
                                {row.entityId.slice(0, 10)}
                              </p>
                            </>
                          )}
                        </td>
                      ) : null}
                      {!audView.hiddenColumns.includes("metadata") ? (
                        <td className={cn("cell-note", pad)}>{renderMetadataEntries(row.metadataJson, currency)}</td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableRegion>
        )}
        {loaded ? (
          <ListFooter
            shown={items.length}
            hasMore={Boolean(nextCursor)}
            onMore={() => void load(nextCursor)}
            label="Load more entries"
          />
        ) : null}{" "}
      </Card>
    </div>
  );
}

export default function AuditScreen() {
  return (
    <DemoData>
      <AuditView />
    </DemoData>
  );
}
