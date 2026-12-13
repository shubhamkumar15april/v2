"use client";

import React, { useEffect, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { isDemoMode } from "@/shared/config/mode";
import { cn } from "@/shared/lib/utils";

interface AuditRow {
  id: string;
  occurredAt: string;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  metadataJson: string;
}

function renderMetadataEntries(raw: string) {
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
              <span className="font-medium text-[var(--color-text-primary)]">{k}:</span> {String(v ?? "—")}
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

export default function AuditScreen() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const audView = prefs.views.audit;
  const [items, setItems] = useState<AuditRow[]>([]);
  const [manualEntityFilter, setManualEntityFilter] = useState<string | null>(null);
  const entityFilter = manualEntityFilter ?? (audView.defaultFilter === "all" ? "" : audView.defaultFilter);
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
      const qs = new URLSearchParams();
      if (entityFilter.trim()) qs.set("entity", entityFilter.trim());
      if (debouncedSearch) qs.set("q", debouncedSearch);
      if (cursor) qs.set("cursor", cursor);
      qs.set("limit", String(audView.pageSize));
      const { data } = await apiFetch<{ items: AuditRow[]; nextCursor: string | null }>(`/api/v1/audit?${qs.toString()}`);
      setItems((prev) => (cursor ? [...prev, ...data.items] : data.items));
      setNextCursor(data.nextCursor);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load audit log.");
    }
  };

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const qs = new URLSearchParams();
    if (entityFilter.trim()) qs.set("entity", entityFilter.trim());
    if (debouncedSearch) qs.set("q", debouncedSearch);
    qs.set("limit", String(audView.pageSize));
    void apiFetch<{ items: AuditRow[]; nextCursor: string | null }>(`/api/v1/audit?${qs.toString()}`)
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Audit log requires Owner role.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, audView.pageSize, authenticated, debouncedSearch, demo, entityFilter]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Immutable Audit Log" subtitle="Metadata-only operational audit events (zero PII/health data)" />
        <Card>
          <CardTitle>Audit Log (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Append-only PostgreSQL audit logging is active in server mode.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Immutable Audit Log"
        subtitle="Metadata-only operational audit events (zero PII/health data)"
        actions={
          <ViewCustomizer
            sectionKey="audit"
            title="Audit Log"
            columns={[
              { id: "actor", label: "Actor role" },
              { id: "entity", label: "Entity reference" },
              { id: "metadata", label: "Metadata JSON" },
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
            ]}
            onApplyFilter={(f) => setManualEntityFilter(f === "all" ? "" : f)}
          />
        }
      />

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-medium">
            <span>Entity filter:</span>
            <select
              value={entityFilter}
              onChange={(e) => setManualEntityFilter(e.target.value)}
              className="min-h-11 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-sm"
            >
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
            </select>
          </label>
          <input
            type="text"
            aria-label="Search audit events"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search action, entity ID, metadata…"
            className="min-h-11 w-64 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-sm"
          />
        </div>

        <div tabIndex={0} role="region" aria-label="Immutable audit log table" className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                <th className="py-2 pr-3">Occurred</th>
                {!audView.hiddenColumns.includes("actor") ? <th className="py-2 pr-3">Actor Role</th> : null}
                <th className="py-2 pr-3">Action</th>
                {!audView.hiddenColumns.includes("entity") ? <th className="py-2 pr-3">Entity</th> : null}
                {!audView.hiddenColumns.includes("metadata") ? <th className="py-2">Metadata</th> : null}
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td
                    colSpan={
                      5 -
                      [
                        audView.hiddenColumns.includes("actor"),
                        audView.hiddenColumns.includes("entity"),
                        audView.hiddenColumns.includes("metadata"),
                      ].filter(Boolean).length
                    }
                    className="py-6 text-center text-xs text-[var(--color-text-secondary)]"
                  >
                    No audit entries match the selected filter.
                  </td>
                </tr>
              ) : (
                items.map((row) => {
                  const pad = audView.density === "compact" ? "py-1.5" : "py-2.5";
                  return (
                    <tr key={row.id} className="border-b border-[var(--color-border)]">
                      <td className={cn("pr-3 font-mono text-xs whitespace-nowrap", pad)}>
                        {row.occurredAt.slice(0, 19).replace("T", " ")}
                      </td>
                    {!audView.hiddenColumns.includes("actor") ? (
                      <td className={cn("pr-3 capitalize", pad)}>{row.actorRole}</td>
                    ) : null}
                    <td className={cn("pr-3 font-mono text-xs", pad)}>{row.action}</td>
                    {!audView.hiddenColumns.includes("entity") ? (
                      <td className={cn("pr-3", pad)}>
                        {row.entityType}:{row.entityId.slice(0, 10)}
                      </td>
                    ) : null}
                    {!audView.hiddenColumns.includes("metadata") ? (
                      <td className={pad}>{renderMetadataEntries(row.metadataJson)}</td>
                    ) : null}
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {nextCursor ? (
          <Button type="button" variant="secondary" allowOffline onClick={() => void load(nextCursor)}>
            Load more
          </Button>
        ) : null}
      </Card>
    </div>
  );
}
