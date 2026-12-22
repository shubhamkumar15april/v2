"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { isDemoMode } from "@/shared/config/mode";
import { MEMBERS_MENU, SecondaryLayout } from "@/shared/navigation";
import { cn } from "@/shared/lib/utils";
import { listLeads, type Lead } from "../api/leads";
import { formatStatus } from "@/shared/lib/format";
import { Notice } from "@/shared/ui/notice";

const LEADS_CRUMBS = [{ label: "Members", href: "/members" }, { label: "Leads" }];

const STAGE_TONE: Record<string, "active" | "warning" | "danger" | "neutral" | "scheduled"> = {
  new: "scheduled",
  contacted: "warning",
  trial_booked: "scheduled",
  won: "active",
  lost: "danger",
};

function LeadsPageContent() {
  const demo = isDemoMode();
  const searchParams = useSearchParams();
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const leadView = prefs.views.leads;
  const defaultStageFilter = leadView.defaultFilter;
  const [leads, setLeads] = useState<Lead[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [funnel, setFunnel] = useState<Record<string, number>>({});
  const [manualStageFilter, setManualStageFilter] = useState<string | null>(null);
  const stageFilter = useMemo(
    () => manualStageFilter ?? (defaultStageFilter === "all" ? "" : defaultStageFilter),
    [manualStageFilter, defaultStageFilter],
  );
  const followUpFromUrl = searchParams.get("followUpDue") === "true";
  const createdLeadId = searchParams.get("created");
  const [followUpOverride, setFollowUpOverride] = useState<boolean | null>(null);
  const followUpDue = followUpOverride ?? followUpFromUrl;
  const setFollowUpDue = setFollowUpOverride;

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || demo || !authenticated) return;
    setLoadingMore(true);
    try {
      const data = await listLeads(apiFetch, {
        limit: leadView.pageSize,
        cursor: nextCursor,
        stage: stageFilter || undefined,
        followUpDue,
        q: debouncedSearch || undefined,
      });
      setLeads((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more leads.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void listLeads(apiFetch, {
      limit: leadView.pageSize,
      stage: stageFilter || undefined,
      followUpDue,
      q: debouncedSearch || undefined,
    })
      .then((data) => {
        if (!active) return;
        setLeads(data.items);
        setNextCursor(data.nextCursor ?? null);
        setFunnel(data.funnel);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load leads.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, demo, followUpDue, leadView.pageSize, stageFilter]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Leads" subtitle="Track prospects from first inquiry to joining" breadcrumbs={LEADS_CRUMBS} />
        <SecondaryLayout menu={MEMBERS_MENU} basePath="/members" filterLabel="Filter member tools">
          <Card>
            <CardTitle>Leads CRM (Demo)</CardTitle>
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
              Lead CRM, stage transitions, and atomic conversion are available in server mode.
            </p>
          </Card>
        </SecondaryLayout>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leads"
        subtitle="Track prospects from first inquiry to joining"
        breadcrumbs={LEADS_CRUMBS}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild>
              <Link href="/members/new?kind=lead">Add lead</Link>
            </Button>
            <ViewCustomizer
              sectionKey="leads"
              title="Leads"
              columns={[
                { id: "phone", label: "Phone" },
                { id: "source", label: "Source" },
                { id: "followUpOn", label: "Follow-up date" },
              ]}
              filterOptions={[
                { value: "all", label: "All stages" },
                { value: "new", label: "New leads" },
                { value: "contacted", label: "Contacted" },
                { value: "trial_booked", label: "Trial booked" },
                { value: "won", label: "Won" },
                { value: "lost", label: "Lost" },
              ]}
              onApplyFilter={(f) => setManualStageFilter(f === "all" ? "" : f)}
            />
          </div>
        }
      />

      <SecondaryLayout menu={MEMBERS_MENU} basePath="/members" filterLabel="Filter member tools">
        {createdLeadId ? (
          <Notice tone="success">
            Lead saved.{" "}
            <Link href={`/leads/view?id=${encodeURIComponent(createdLeadId)}`} className="font-semibold underline">
              Open lead
            </Link>
          </Notice>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
          >
            {error}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {["new", "contacted", "trial_booked", "won", "lost"].map((st) => (
            <Card key={st} className="p-3">
              <p className="text-xs font-medium text-[var(--color-text-secondary)] capitalize">{formatStatus(st)}</p>
              <p className="tabular-nums mt-1 text-xl font-bold">{funnel[st] ?? 0}</p>
            </Card>
          ))}
        </div>

        <div>
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle>Pipeline</CardTitle>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  aria-label="Search leads"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name, phone, email…"
                  className="min-h-11 w-48 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-sm"
                />
                <label className="inline-flex items-center gap-2 text-xs font-medium">
                  <span>Stage</span>
                  <select
                    value={stageFilter}
                    onChange={(e) => setManualStageFilter(e.target.value)}
                    className="min-h-11 rounded-md border border-[var(--color-border)] px-2.5 py-1.5 text-sm"
                  >
                    <option value="">All stages</option>
                    <option value="new">New</option>
                    <option value="contacted">Contacted</option>
                    <option value="trial_booked">Trial booked</option>
                    <option value="won">Won</option>
                    <option value="lost">Lost</option>
                  </select>
                </label>
                <label className="inline-flex min-h-11 items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={followUpDue}
                    onChange={(e) => setFollowUpDue(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span>Follow-up due</span>
                </label>
              </div>
            </div>

            {leads.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">No leads match the selected filters.</p>
            ) : (
              <div tabIndex={0} role="region" aria-label="Leads pipeline table" className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                      <th className="py-2 pr-3">Name</th>
                      {!leadView.hiddenColumns.includes("phone") ? <th className="py-2 pr-3">Phone</th> : null}
                      {!leadView.hiddenColumns.includes("source") ? <th className="py-2 pr-3">Source</th> : null}
                      <th className="py-2 pr-3">Stage</th>
                      {!leadView.hiddenColumns.includes("followUpOn") ? <th className="py-2">Follow-up</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {leads.map((l) => {
                      const pad = leadView.density === "compact" ? "py-1.5" : "py-2.5";
                      return (
                        <tr key={l.id} className="border-b border-[var(--color-border)]">
                          <td className={cn("pr-3", pad)}>
                            <Link
                              href={`/leads/view?id=${l.id}`}
                              className="font-semibold text-[var(--color-accent-text)] hover:underline"
                            >
                              {l.firstName} {l.lastName}
                            </Link>
                          </td>
                          {!leadView.hiddenColumns.includes("phone") ? (
                            <td className={cn("pr-3 font-mono text-xs", pad)}>{l.phone}</td>
                          ) : null}
                          {!leadView.hiddenColumns.includes("source") ? (
                            <td className={cn("pr-3 capitalize", pad)}>{formatStatus(l.source)}</td>
                          ) : null}
                          <td className={cn("pr-3", pad)}>
                            <StatusBadge tone={STAGE_TONE[l.stage] ?? "neutral"} label={formatStatus(l.stage)} />
                          </td>
                          {!leadView.hiddenColumns.includes("followUpOn") ? (
                            <td className={cn("text-xs", pad)}>{l.followUpOn ?? "—"}</td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {nextCursor ? (
              <div className="flex justify-center border-t border-[var(--color-border)] pt-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={loadingMore}
                  onClick={() => void loadMore()}
                >
                  Load more leads
                </Button>
              </div>
            ) : null}
          </Card>
        </div>
      </SecondaryLayout>
    </div>
  );
}

export default function LeadsScreen() {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading leads...</p>}>
      <LeadsPageContent />
    </Suspense>
  );
}
