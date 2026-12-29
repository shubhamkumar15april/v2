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
import { MEMBERS_MENU, SecondaryLayout } from "@/shared/navigation";
import { cn } from "@/shared/lib/utils";
import { listLeads, type Lead } from "../api/leads";
import { formatStatus, formatDate } from "@/shared/lib/format";
import { Notice } from "@/shared/ui/notice";
import { SummaryCard } from "@/shared/ui/summary-card";
import { DemoData } from "@/shared/auth/demo-data";
import { isDemoMode } from "@/shared/config/mode";
import { NoMatches } from "@/shared/ui/empty-state";
import { UserPlus } from "lucide-react";
import { ListFooter } from "@/shared/ui/list-footer";
import { TableRegion } from "@/shared/ui/table-region";
import { FilterBar, SearchField, FilterSelect, FilterCheck } from "@/shared/ui/filter-bar";
import { SkeletonFigure, SkeletonRows } from "@/shared/ui/skeleton";
import { PageSkeleton } from "@/shared/ui/skeleton";

const LEADS_CRUMBS = [{ label: "Members", href: "/members" }, { label: "Enquiries" }];

const STAGE_TONE: Record<string, "active" | "warning" | "danger" | "neutral" | "scheduled"> = {
  new: "scheduled",
  contacted: "warning",
  trial_booked: "scheduled",
  won: "active",
  lost: "danger",
};

function LeadsPageContent() {
  const searchParams = useSearchParams();
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const leadView = prefs.views.leads;
  const defaultStageFilter = leadView.defaultFilter;
  const [leads, setLeads] = useState<Lead[]>([]);
  /** The first answer is in; until then nothing may be called empty. */
  const [loaded, setLoaded] = useState(false);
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
    if (!nextCursor || loadingMore || !authenticated) return;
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
      setError(err instanceof ApiProblemError ? err.message : "More enquiries could not be loaded.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!authenticated) return;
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
        setLoaded(true);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "The enquiries could not be loaded.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, followUpDue, leadView.pageSize, stageFilter]);

  const filtersActive = Boolean(searchQuery || stageFilter || followUpDue);
  const clearFilters = () => {
    setSearchQuery("");
    setManualStageFilter("");
    setFollowUpDue(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Enquiries"
        subtitle="Follow each person from their first enquiry to joining"
        breadcrumbs={LEADS_CRUMBS}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* Signed in, the header has this button on a computer. */}
            <Button asChild className={isDemoMode() ? undefined : "lg:hidden"}>
              <Link href="/leads/new">New enquiry</Link>
            </Button>
          </div>
        }
      />

      <SecondaryLayout menu={MEMBERS_MENU} basePath="/members">
        {createdLeadId ? (
          <Notice tone="success">
            Enquiry saved.{" "}
            <Link href={`/leads/view?id=${encodeURIComponent(createdLeadId)}`} className="font-semibold underline">
              Open enquiry
            </Link>{" "}
            or{" "}
            <Link href={`/members/new?leadId=${encodeURIComponent(createdLeadId)}`} className="font-semibold underline">
              Enroll and pay
            </Link>
          </Notice>
        ) : null}

        <Notice tone="error">{error}</Notice>

        <div className="stat-strip grid-cols-2 @xl:grid-cols-5">
          {["new", "contacted", "trial_booked", "won", "lost"].map((st) => (
            <SummaryCard key={st} label={formatStatus(st)} value={loaded ? (funnel[st] ?? 0) : <SkeletonFigure />} />
          ))}
        </div>

        <div>
          <Card className="space-y-4">
            <CardTitle className="sr-only">Pipeline</CardTitle>
            <FilterBar
              active={filtersActive}
              onClear={clearFilters}
              view={
                <ViewCustomizer
                  sectionKey="leads"
                  title="Enquiries"
                  columns={[
                    { id: "phone", label: "Phone" },
                    { id: "source", label: "Source" },
                    { id: "followUpOn", label: "Follow-up date" },
                  ]}
                  filterOptions={[
                    { value: "all", label: "All stages" },
                    { value: "new", label: "New enquiries" },
                    { value: "contacted", label: "Contacted" },
                    { value: "trial_booked", label: "Trial booked" },
                    { value: "won", label: "Won" },
                    { value: "lost", label: "Lost" },
                  ]}
                  onApplyFilter={(f) => setManualStageFilter(f === "all" ? "" : f)}
                />
              }
            >
              <SearchField
                label="Search enquiries"
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search name, phone, email…"
              />
              <FilterSelect label="Stage" value={stageFilter} onChange={setManualStageFilter}>
                <option value="">All stages</option>
                <option value="new">New</option>
                <option value="contacted">Contacted</option>
                <option value="trial_booked">Trial booked</option>
                <option value="won">Won</option>
                <option value="lost">Lost</option>
              </FilterSelect>
              <FilterCheck label="Follow-up due" checked={followUpDue} onChange={setFollowUpDue} />
            </FilterBar>
            {!loaded ? (
              error ? null : (
                <SkeletonRows label="enquiries" />
              )
            ) : leads.length === 0 ? (
              <NoMatches what="enquiries" active={filtersActive} onClear={clearFilters} icon={UserPlus} />
            ) : (
              <TableRegion label="Enquiries table">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      {!leadView.hiddenColumns.includes("phone") ? <th>Phone</th> : null}
                      {!leadView.hiddenColumns.includes("source") ? <th>Source</th> : null}
                      <th>Stage</th>
                      {!leadView.hiddenColumns.includes("followUpOn") ? <th>Follow-up</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {leads.map((l) => {
                      const pad = leadView.density === "compact" ? "py-1.5" : "";
                      return (
                        <tr key={l.id} className="stack-row">
                          <td className={cn("cell-lead", pad)}>
                            <Link
                              href={`/leads/view?id=${l.id}`}
                              className="font-semibold text-[var(--color-accent-text)] hover:underline"
                            >
                              {l.firstName} {l.lastName}
                            </Link>
                          </td>
                          {!leadView.hiddenColumns.includes("phone") ? (
                            <td className={cn("cell-detail tabular-nums", pad)}>{l.phone}</td>
                          ) : null}
                          {!leadView.hiddenColumns.includes("source") ? (
                            <td className={cn("cell-note", pad)}>{formatStatus(l.source)}</td>
                          ) : null}
                          <td className={cn("cell-figure", pad)}>
                            <StatusBadge tone={STAGE_TONE[l.stage] ?? "neutral"} label={formatStatus(l.stage)} />
                          </td>
                          {!leadView.hiddenColumns.includes("followUpOn") ? (
                            <td data-label="Follow-up" className={cn("cell-state", pad)}>
                              {l.followUpOn ? formatDate(l.followUpOn) : "—"}
                            </td>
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
                shown={leads.length}
                hasMore={Boolean(nextCursor)}
                loading={loadingMore}
                onMore={() => void loadMore()}
                label="Load more enquiries"
              />
            ) : null}{" "}
          </Card>
        </div>
      </SecondaryLayout>
    </div>
  );
}

export default function LeadsScreen() {
  return (
    <DemoData>
      <Suspense fallback={<PageSkeleton label="enquiries" />}>
        <LeadsPageContent />
      </Suspense>
    </DemoData>
  );
}
