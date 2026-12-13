"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  RefreshCw,
  Search,
  ShieldAlert,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MemberStatusBadge } from "@/components/members/member-status-badge";
import { MemberAddWorkspace } from "@/components/members/member-add-workspace";
import {
  MemberAccountPanel,
  MemberAttendancePanel,
  MemberEnrollReceiptPanel,
  MemberIssuesPanel,
  MemberRenewalsPanel,
} from "@/components/members/member-workspace-panels";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useDemoStore } from "@/demo/demo-store";
import type { DerivedMemberStatus } from "@/demo/types";
import { diffDaysIso, formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";

type MembersTabId =
  | "directory"
  | "add"
  | "enroll"
  | "attendance"
  | "renewals"
  | "account"
  | "issues";

const VALID_TABS = new Set<MembersTabId>([
  "directory",
  "add",
  "enroll",
  "attendance",
  "renewals",
  "account",
  "issues",
]);

interface NavGroupItem {
  id: MembersTabId;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  badge?: string;
}

const TAB_TITLES: Record<MembersTabId, { title: string; subtitle: string }> = {
  directory: {
    title: "Members",
    subtitle: "Operational directory for intake, billing receipts, attendance, renewals, and member issues",
  },
  add: {
    title: "Members · Add & Duplicate Check",
    subtitle: "Register new members with real-time duplicate name and phone screening at bottom",
  },
  enroll: {
    title: "Members · Enroll & Fee Receipts",
    subtitle: "Assign membership plans, collect payments, and issue printable fee receipts",
  },
  attendance: {
    title: "Members · Attendance Desk",
    subtitle: "Verify gate access status, check in members, and review recent floor visits",
  },
  renewals: {
    title: "Members · Monitor Renewals",
    subtitle: "Track expiring memberships, log follow-ups, and trigger 1-click renewals",
  },
  account: {
    title: "Members · Member Account 360°",
    subtitle: "Inspect balances, active memberships, invoices, payment receipts, and activity",
  },
  issues: {
    title: "Members · Handle Member Issues",
    subtitle: "Triage unpaid dues, failed biometric door syncs, and member deletion requests",
  },
};

function MembersHubFrame({
  demo,
  directoryActions,
  directoryContent,
  renewalsBadge,
  issuesBadge,
}: {
  demo: boolean;
  directoryActions: React.ReactNode;
  directoryContent: React.ReactNode;
  renewalsBadge?: string;
  issuesBadge?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useSession();
  const { state: demoState } = useDemoStore();
  const effectiveRole = demo ? demoState.activeRole : (user?.role ?? null);
  const isDesk = effectiveRole === "owner" || effectiveRole === "manager" || effectiveRole === "reception";
  const isManagement = effectiveRole === "owner" || effectiveRole === "manager";

  const rawTab = searchParams.get("tab") as MembersTabId | null;
  const activeTab: MembersTabId = isDesk && rawTab && VALID_TABS.has(rawTab) ? rawTab : "directory";
  const scopedMemberId = searchParams.get("memberId") ?? "";
  const scopedStep = searchParams.get("step") === "enroll" ? "enroll" : undefined;

  const [railCollapsed, setRailCollapsed] = useState(false);
  const [railQuery, setRailQuery] = useState("");
  const [tabHistory, setTabHistory] = useState<string[]>([]);

  const navigateTab = (tab: MembersTabId, extra?: { memberId?: string; step?: "enroll" | "pay_now" }) => {
    setRailQuery("");
    const currentQs = searchParams.toString();
    const currentUrl = currentQs ? `${pathname}?${currentQs}` : pathname;
    const next = new URLSearchParams();
    if (tab !== "directory") next.set("tab", tab);
    if (extra?.memberId) next.set("memberId", extra.memberId);
    if (extra?.step) next.set("step", extra.step);
    const qs = next.toString();
    const nextUrl = qs ? `${pathname}?${qs}` : pathname;
    if (nextUrl !== currentUrl) {
      setTabHistory((prev) => [...prev.slice(-9), currentUrl]);
      router.push(nextUrl, { scroll: false });
    }
  };

  const navigateBack = () => {
    setRailQuery("");
    if (tabHistory.length > 0) {
      const previous = tabHistory[tabHistory.length - 1]!;
      setTabHistory((prev) => prev.slice(0, -1));
      router.push(previous, { scroll: false });
      return;
    }
    navigateTab("directory");
  };

  const groups: { group: string; items: NavGroupItem[] }[] = useMemo(() => {
    const allGroups: { group: string; items: NavGroupItem[] }[] = [
      {
        group: "Intake & Profiles",
        items: [
          {
            id: "directory",
            label: "Directory",
            description: "Search, filter, and quick-view all members",
            icon: Users,
          },
          ...(isDesk
            ? [
                {
                  id: "add" as const,
                  label: "Add member & check",
                  description: "Register member with live bottom duplicate screen",
                  icon: UserPlus,
                },
              ]
            : []),
        ],
      },
      ...(isDesk
        ? [
            {
              group: "Billing & Floor",
              items: [
                {
                  id: "enroll" as const,
                  label: "Enroll & fee receipts",
                  description: "Assign plans, collect fees, and print receipts",
                  icon: CreditCard,
                },
                {
                  id: "attendance" as const,
                  label: "Track attendance",
                  description: "Gate verification, desk check-ins, and overrides",
                  icon: ClipboardCheck,
                },
                {
                  id: "renewals" as const,
                  label: "Monitor renewals",
                  description: "Upcoming expiries, follow-ups, and quick renew",
                  icon: RefreshCw,
                  ...(renewalsBadge ? { badge: renewalsBadge } : {}),
                },
              ],
            },
            {
              group: "Account & Care",
              items: [
                {
                  id: "account" as const,
                  label: "View account",
                  description: "360° balances, invoices, receipts, and history",
                  icon: UserCheck,
                },
                {
                  id: "issues" as const,
                  label: "Member issues",
                  description: "Overdue dues, door sync alerts, and requests",
                  icon: ShieldAlert,
                  ...(issuesBadge ? { badge: issuesBadge } : {}),
                },
              ],
            },
          ]
        : []),
    ];
    return allGroups;
  }, [isDesk, issuesBadge, renewalsBadge]);

  const normalizedSearch = railQuery.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!normalizedSearch) return groups;
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (item) =>
            item.label.toLowerCase().includes(normalizedSearch) ||
            item.description.toLowerCase().includes(normalizedSearch) ||
            g.group.toLowerCase().includes(normalizedSearch),
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [groups, normalizedSearch]);

  const hubCards = useMemo(() => groups.flatMap((g) => g.items).filter((i) => i.id !== "directory"), [groups]);
  const headerMeta = TAB_TITLES[activeTab];

  return (
    <div className="space-y-6">
      <PageHeader
        title={headerMeta.title}
        subtitle={headerMeta.subtitle}
        backHref={activeTab !== "directory" ? pathname : undefined}
        backLabel="All Members"
        onBack={activeTab !== "directory" ? navigateBack : undefined}
        actions={
          activeTab === "directory" || (!demo && isManagement) ? (
            <div className="flex flex-wrap gap-2">
              {activeTab === "directory" ? directoryActions : null}
              {!demo && isManagement ? (
                <Button asChild variant="secondary">
                  <Link href="/members/import">
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    <span>Import CSV</span>
                  </Link>
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
      />

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {/* Left Navigation Rail matching /settings layout */}
        <aside
          className={cn(
            "no-print w-full min-w-0 shrink-0 transition-[width] duration-200 lg:sticky lg:top-20",
            railCollapsed ? "lg:w-[68px]" : "lg:w-64",
          )}
          aria-label="Members workspace sections"
        >
          <div className="glass-panel space-y-3 rounded-2xl border border-[var(--color-border)] p-3">
            <div className={cn("flex items-center gap-2", railCollapsed ? "justify-center" : "justify-between")}>
              {!railCollapsed ? (
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--color-text-secondary)]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    aria-label="Filter member tools"
                    value={railQuery}
                    onChange={(e) => setRailQuery(e.target.value)}
                    placeholder="Filter member tools..."
                    className="min-h-9 w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] py-1.5 pr-2.5 pl-8 text-xs text-[var(--color-text-primary)]"
                  />
                </div>
              ) : null}
              <button
                type="button"
                aria-label={railCollapsed ? "Expand members menu" : "Collapse members menu"}
                aria-expanded={!railCollapsed}
                title={railCollapsed ? "Expand members menu" : "Collapse members menu"}
                onClick={() => setRailCollapsed((prev) => !prev)}
                className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] lg:inline-flex"
              >
                {railCollapsed ? (
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {filteredGroups.map((group, idx) => (
              <div
                key={group.group}
                className={cn("space-y-1", idx > 0 ? "border-t border-[var(--color-border)] pt-2.5" : "")}
              >
                {!railCollapsed ? (
                  <p className="px-3 pb-0.5 text-[10px] font-semibold tracking-wider text-[var(--color-text-secondary)] uppercase">
                    {group.group}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-1 lg:flex-col">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          navigateTab(
                            item.id,
                            scopedMemberId && (item.id === "enroll" || item.id === "account")
                              ? { memberId: scopedMemberId }
                              : undefined,
                          )
                        }
                        aria-current={active ? "page" : undefined}
                        aria-label={railCollapsed ? item.label : undefined}
                        title={railCollapsed ? item.label : undefined}
                        className={cn(
                          "flex min-h-9 items-center rounded-xl py-1.5 text-left text-xs font-medium transition-colors lg:w-full",
                          railCollapsed ? "justify-center px-0" : "justify-between gap-2 px-3",
                          active
                            ? "bg-[var(--color-accent-soft)] font-semibold text-[var(--color-accent-text)]"
                            : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]",
                        )}
                      >
                        <span className="flex items-center gap-2">
                          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          {!railCollapsed ? <span>{item.label}</span> : null}
                        </span>
                        {!railCollapsed && item.badge ? (
                          <span className="rounded-md bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-accent-text)] tabular-nums">
                            {item.badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Right Main Content Workspace */}
        <div className="w-full min-w-0 flex-1 space-y-6">
          {activeTab === "directory" ? (
            <>
              {/* Quick Operational Directory Cards mirroring /settings hub cards */}
              <div className="no-print grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {hubCards.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => navigateTab(card.id)}
                      className="group flex w-full min-w-0 items-center justify-between gap-3 overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3.5 text-left transition-colors hover:border-[var(--color-accent)] hover:bg-[var(--color-bg-subtle)]/50"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-sm font-semibold text-[var(--color-text-primary)]">
                              {card.label}
                            </p>
                            {card.badge ? (
                              <span className="rounded-md bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-accent-text)] tabular-nums">
                                {card.badge}
                              </span>
                            ) : null}
                          </div>
                          <p className="truncate text-xs text-[var(--color-text-secondary)]">
                            {card.description}
                          </p>
                        </div>
                      </div>
                      <ArrowRight
                        className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--color-accent-text)]"
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>

              {directoryContent}
            </>
          ) : null}

          {activeTab === "add" ? (
            <MemberAddWorkspace
              onCreated={(created) => navigateTab("account", { memberId: created.id })}
              onSelectExisting={(memId, action) =>
                navigateTab(action, action === "enroll" ? { memberId: memId, step: "enroll" } : { memberId: memId })
              }
              onCancel={navigateBack}
            />
          ) : null}

          {activeTab === "enroll" ? (
            <MemberEnrollReceiptPanel
              initialMemberId={scopedMemberId}
              initialStep={scopedStep}
              onOpenAccount={(memId) => navigateTab("account", { memberId: memId })}
              onBack={navigateBack}
            />
          ) : null}

          {activeTab === "attendance" ? (
            <MemberAttendancePanel
              onOpenAccount={(memId) => navigateTab("account", { memberId: memId })}
            />
          ) : null}

          {activeTab === "renewals" ? (
            <MemberRenewalsPanel
              onOpenEnrollForMember={(memId) => navigateTab("enroll", { memberId: memId })}
              onOpenAccount={(memId) => navigateTab("account", { memberId: memId })}
            />
          ) : null}

          {activeTab === "account" ? (
            <MemberAccountPanel
              initialMemberId={scopedMemberId}
              onCollectForMember={(memId) => navigateTab("enroll", { memberId: memId })}
            />
          ) : null}

          {activeTab === "issues" ? (
            <MemberIssuesPanel
              onCollectForMember={(memId) => navigateTab("enroll", { memberId: memId })}
              onOpenAccount={(memId) => navigateTab("account", { memberId: memId })}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* SERVER MODE DIRECTORY + HUB WRAPPER                                        */
/* -------------------------------------------------------------------------- */

interface ServerMemberSummary {
  id: string;
  memberCode: string;
  displayName: string;
  phone: string | null;
  accessStatus: DerivedMemberStatus;
  version: number;
}

interface ServerMemberDetail {
  id: string;
  memberCode: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  accessStatus: DerivedMemberStatus;
  outstandingMinor: number;
  currency: string;
}

interface ServerTrainerOption {
  id: string;
  name: string;
}

function ServerMembersContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { branchId, authenticated, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const memView = getSectionView("members");

  const urlQuery = searchParams.get("q") ?? "";
  const urlStatus = searchParams.get("status") ?? memView.defaultFilter ?? "all";
  const urlTrainer = searchParams.get("trainerId") ?? "all";
  const urlRenewalDue = searchParams.get("renewalDue") === "true";
  const previewId = searchParams.get("preview");

  const [searchInput, setSearchInput] = useState(urlQuery);
  const [prevUrlQuery, setPrevUrlQuery] = useState(urlQuery);
  if (prevUrlQuery !== urlQuery) {
    setPrevUrlQuery(urlQuery);
    setSearchInput(urlQuery);
  }
  const [items, setItems] = useState<ServerMemberSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [trainers, setTrainers] = useState<ServerTrainerOption[]>([]);
  const [previewMember, setPreviewMember] = useState<ServerMemberDetail | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [badges, setBadges] = useState<{ renewals?: string; issues?: string }>({});

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput === urlQuery) return;
      const next = new URLSearchParams(searchParams.toString());
      if (searchInput.trim()) next.set("q", searchInput.trim());
      else next.delete("q");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, urlQuery, pathname, router, searchParams]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void Promise.all([
      apiFetch<{ items: ServerTrainerOption[] }>("/api/v1/trainers"),
      apiFetch<{ renewalsDueCount?: number; openInvoicesCount?: number }>("/api/v1/overview").catch(() => ({
        data: { renewalsDueCount: undefined, openInvoicesCount: undefined },
      })),
    ])
      .then(([tr, ov]) => {
        if (!active) return;
        setTrainers(tr.data.items);
        setBadges({
          renewals: ov.data.renewalsDueCount && ov.data.renewalsDueCount > 0 ? String(ov.data.renewalsDueCount) : undefined,
          issues: ov.data.openInvoicesCount && ov.data.openInvoicesCount > 0 ? String(ov.data.openInvoicesCount) : undefined,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const qs = new URLSearchParams();
    if (urlQuery.trim()) qs.set("q", urlQuery.trim());
    if (urlStatus !== "all") qs.set("status", urlStatus);
    if (urlTrainer !== "all") qs.set("trainerId", urlTrainer);
    if (urlRenewalDue) qs.set("renewalDue", "true");
    qs.set("limit", String(memView.pageSize));

    void apiFetch<{ items: ServerMemberSummary[]; nextCursor: string | null }>(`/api/v1/members?${qs.toString()}`)
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor);
        setError(null);
        setLoadingList(false);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiProblemError ? err.message : "Failed to load members.");
          setLoadingList(false);
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, memView.pageSize, urlQuery, urlStatus, urlTrainer, urlRenewalDue]);

  useEffect(() => {
    if (!authenticated || !previewId) {
      return;
    }
    let active = true;
    void apiFetch<ServerMemberDetail>(`/api/v1/members/${previewId}`)
      .then(({ data }) => {
        if (active) {
          setPreviewMember(data);
          setPreviewError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setPreviewMember(null);
          setPreviewError(err instanceof ApiProblemError ? err.message : "Unable to load member preview.");
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, previewId]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    const qs = new URLSearchParams();
    if (urlQuery.trim()) qs.set("q", urlQuery.trim());
    if (urlStatus !== "all") qs.set("status", urlStatus);
    if (urlTrainer !== "all") qs.set("trainerId", urlTrainer);
    if (urlRenewalDue) qs.set("renewalDue", "true");
    qs.set("limit", String(memView.pageSize));
    qs.set("cursor", nextCursor);
    try {
      const { data } = await apiFetch<{ items: ServerMemberSummary[]; nextCursor: string | null }>(`/api/v1/members?${qs.toString()}`);
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load next page.");
    } finally {
      setLoadingMore(false);
    }
  };

  const updateFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (value && value !== "all" && value !== "false") next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const openPreview = (memberId: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("preview", memberId);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const closePreview = () => {
    setPreviewMember(null);
    const next = new URLSearchParams(searchParams.toString());
    next.delete("preview");
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const directoryActions = (
    <ViewCustomizer
      sectionKey="members"
      title="Members"
      columns={[
        { id: "phone", label: "Phone" },
        { id: "code", label: "Member code" },
        { id: "status", label: "Access status" },
      ]}
      filterOptions={[
        { value: "all", label: "All statuses" },
        { value: "active", label: "Active only" },
        { value: "frozen", label: "Frozen only" },
        { value: "scheduled", label: "Scheduled only" },
        { value: "expired", label: "Expired only" },
        { value: "none", label: "No plan" },
      ]}
      onApplyFilter={(f) => updateFilter("status", f === "all" ? null : f)}
    />
  );

  const directoryContent = (
    <div className="space-y-4">
      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}

      <Card>
        <div className="grid gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search members"
              placeholder="Search name, phone, email, or code (e.g. M-000001)..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] py-2 pr-3 pl-9 text-sm text-[var(--color-text-primary)]"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={urlStatus}
            onChange={(e) => {
              const val = e.target.value;
              const next = new URLSearchParams(searchParams.toString());
              if (val === "all" && memView.defaultFilter === "all") next.delete("status");
              else next.set("status", val);
              const qs = next.toString();
              router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
            }}
            className="min-h-11 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="frozen">Frozen</option>
            <option value="scheduled">Scheduled</option>
            <option value="expired">Expired</option>
            <option value="none">No plan</option>
          </select>

          <select
            aria-label="Filter by trainer"
            value={urlTrainer}
            onChange={(e) => updateFilter("trainerId", e.target.value)}
            className="min-h-11 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
          >
            <option value="all">All trainers</option>
            {trainers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={urlRenewalDue}
              onChange={(e) => updateFilter("renewalDue", e.target.checked ? "true" : null)}
            />
            <span>Renewal due (14-day window)</span>
          </label>

          <button
            type="button"
            onClick={() => {
              setSearchInput("");
              router.push(memView.defaultFilter !== "all" ? `${pathname}?status=all` : pathname);
            }}
            className="font-medium text-[var(--color-accent-text)] hover:underline"
          >
            Clear filters
          </button>
        </div>
      </Card>

      {loadingList && items.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Loading members...</p>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No members matched the active filters.</p>
        </Card>
      ) : (
        <>
          <div tabIndex={0} role="region" aria-label="Members table" className="hidden overflow-x-auto rounded-xl border border-[var(--color-border)] glass-panel md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                <tr>
                  <th className={cn("px-5 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Member</th>
                  {!memView.hiddenColumns.includes("code") ? (
                    <th className={cn("px-4 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Code</th>
                  ) : null}
                  {!memView.hiddenColumns.includes("status") ? (
                    <th className={cn("px-4 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Status</th>
                  ) : null}
                  <th className={cn("px-5 text-right font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {items.map((m) => {
                  const cellPad = memView.density === "compact" ? "py-2" : "py-3.5";
                  return (
                    <tr key={m.id} className="hover:bg-[var(--color-bg-subtle)]/40">
                      <td className={cn("px-5", cellPad)}>
                        <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline">
                          {m.displayName}
                        </Link>
                        {!memView.hiddenColumns.includes("phone") ? (
                          <p className="text-xs text-[var(--color-text-secondary)]">{m.phone ?? "No phone"}</p>
                        ) : null}
                      </td>
                      {!memView.hiddenColumns.includes("code") ? (
                        <td className={cn("px-4 font-mono text-xs text-[var(--color-text-secondary)]", cellPad)}>{m.memberCode}</td>
                      ) : null}
                      {!memView.hiddenColumns.includes("status") ? (
                        <td className={cn("px-4", cellPad)}>
                          <MemberStatusBadge status={m.accessStatus} />
                        </td>
                      ) : null}
                      <td className={cn("px-5 text-right", cellPad)}>
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            href={`${pathname}?tab=account&memberId=${encodeURIComponent(m.id)}`}
                            className="inline-flex min-h-11 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)]"
                          >
                            Account
                          </Link>
                          <button
                            type="button"
                            onClick={() => openPreview(m.id)}
                            className="min-h-11 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
                          >
                            Quick view
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 md:hidden">
            {items.map((m) => (
              <Card key={m.id} className={memView.density === "compact" ? "space-y-1.5 p-3.5" : "space-y-2"}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-accent-text)] hover:underline">
                      {m.displayName}
                    </Link>
                    {!memView.hiddenColumns.includes("phone") ? (
                      <p className="truncate text-xs text-[var(--color-text-secondary)]">
                        {!memView.hiddenColumns.includes("code") ? `${m.memberCode} · ` : ""}{m.phone ?? "No phone"}
                      </p>
                    ) : null}
                  </div>
                  {!memView.hiddenColumns.includes("status") ? (
                    <MemberStatusBadge status={m.accessStatus} />
                  ) : null}
                </div>
                <div className="flex items-center justify-between border-t border-[var(--color-border)] pt-2 text-xs">
                  <Link
                    href={`${pathname}?tab=account&memberId=${encodeURIComponent(m.id)}`}
                    className="font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-accent-text)]"
                  >
                    Account
                  </Link>
                  <button
                    type="button"
                    onClick={() => openPreview(m.id)}
                    className="min-h-11 px-2 font-medium text-[var(--color-accent-text)]"
                  >
                    Quick view
                  </button>
                </div>
              </Card>
            ))}
          </div>

          {nextCursor ? (
            <div className="flex justify-center">
              <Button type="button" variant="secondary" disabled={loadingMore} allowOffline onClick={() => void loadMore()}>
                {loadingMore ? "Loading..." : "Load more"}
              </Button>
            </div>
          ) : null}
        </>
      )}

      <Dialog.Root open={Boolean(previewId)} onOpenChange={(open) => !open && closePreview()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--color-scrim)]/40" />
          <Dialog.Content
            aria-label="Member quick view"
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-[var(--color-border)] glass-popover p-5 text-[var(--color-text-primary)] shadow-xl"
          >
            <Dialog.Description className="sr-only">
              Member quick view showing profile status, membership details, and balance summary.
            </Dialog.Description>
            {previewMember && previewMember.id === previewId ? (
              <>
                <div className="flex items-start justify-between border-b border-[var(--color-border)] pb-3">
                  <div>
                    <Dialog.Title className="text-lg font-bold">
                      {previewMember.firstName} {previewMember.lastName}
                    </Dialog.Title>
                    <p className="text-xs text-[var(--color-text-secondary)]">{previewMember.memberCode}</p>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close drawer"
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-[var(--color-bg-subtle)]"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>

                <div className="mt-4 flex-1 space-y-3 overflow-y-auto text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Access status</span>
                    <MemberStatusBadge status={previewMember.accessStatus} />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Phone</span>
                    <span className="truncate">{previewMember.phone ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Email</span>
                    <span className="truncate">{previewMember.email ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Outstanding balance</span>
                    <span className="tabular-nums font-semibold">
                      {formatMoneyMinor(previewMember.outstandingMinor, previewMember.currency)}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-4">
                  <Button asChild variant="secondary" className="flex-1">
                    <Link href={`${pathname}?tab=enroll&memberId=${encodeURIComponent(previewMember.id)}`}>
                      Collect / Enroll
                    </Link>
                  </Button>
                  <Button asChild className="flex-1">
                    <Link href={`/members/${previewMember.id}`}>Open full profile</Link>
                  </Button>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-3">
                  <Dialog.Title className="text-base font-bold">Member preview</Dialog.Title>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close drawer"
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-[var(--color-bg-subtle)]"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>
                <p className={previewError ? "text-sm text-[var(--color-danger-text)]" : "text-sm text-[var(--color-text-secondary)]"}>
                  {previewError ?? "Loading member preview..."}
                </p>
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );

  return (
    <MembersHubFrame
      demo={false}
      directoryActions={directoryActions}
      directoryContent={directoryContent}
      renewalsBadge={badges.renewals}
      issuesBadge={badges.issues}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* DEMO MODE DIRECTORY + HUB WRAPPER                                          */
/* -------------------------------------------------------------------------- */

function DemoMembersContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { prefs } = useCustomization();
  const memView = prefs.views.members;
  const {
    state,
    getDerivedMemberStatus,
    getMemberActiveMembership,
    getMemberOutstandingMinor,
    getCurrentTrainerForMember,
    getInvoiceOutstandingMinor,
  } = useDemoStore();

  const urlQuery = searchParams.get("q") ?? "";
  const urlStatusParam = searchParams.get("status");
  const defaultMemFilter = memView.defaultFilter;
  const urlStatus = useMemo(
    () => (urlStatusParam ?? defaultMemFilter ?? "all") as DerivedMemberStatus | "all",
    [urlStatusParam, defaultMemFilter],
  );
  const urlTrainer = searchParams.get("trainerId") ?? "all";
  const urlRenewalDue = searchParams.get("renewalDue") === "true";
  const previewId = searchParams.get("preview");

  const [searchInput, setSearchInput] = useState(urlQuery);
  const [prevUrlQuery, setPrevUrlQuery] = useState(urlQuery);
  if (prevUrlQuery !== urlQuery) {
    setPrevUrlQuery(urlQuery);
    setSearchInput(urlQuery);
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput === urlQuery) return;
      const next = new URLSearchParams(searchParams.toString());
      if (searchInput.trim()) next.set("q", searchInput.trim());
      else next.delete("q");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, urlQuery, pathname, router, searchParams]);

  const updateFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (value && value !== "all" && value !== "false") next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const openPreview = (memberId: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("preview", memberId);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const closePreview = () => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("preview");
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const filtered = useMemo(() => {
    const q = urlQuery.trim().toLowerCase();
    return state.members.filter((m) => {
      if (m.status === "anonymized") return false;
      const derived = getDerivedMemberStatus(m.id);
      if (urlStatus !== "all" && derived !== urlStatus) return false;

      const trainer = getCurrentTrainerForMember(m.id);
      if (urlTrainer !== "all" && trainer?.id !== urlTrainer) return false;

      if (urlRenewalDue) {
        const ms = getMemberActiveMembership(m.id);
        if (!ms) return false;
        const delta = diffDaysIso(ms.endDate, state.todayGymDay);
        if (delta < -14 || delta > 14) return false;
      }

      if (!q) return true;
      return (
        `${m.firstName} ${m.lastName}`.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q) ||
        (m.phone ?? "").toLowerCase().includes(q) ||
        (m.email ?? "").toLowerCase().includes(q)
      );
    });
  }, [
    state.members,
    state.todayGymDay,
    urlQuery,
    urlStatus,
    urlTrainer,
    urlRenewalDue,
    getDerivedMemberStatus,
    getCurrentTrainerForMember,
    getMemberActiveMembership,
  ]);

  const demoRenewalsCount = useMemo(
    () =>
      state.memberships.filter((ms) => {
        if (ms.status === "cancelled" || ms.status === "scheduled") return false;
        if (state.memberships.some((other) => other.previousMembershipId === ms.id)) return false;
        return Math.abs(diffDaysIso(ms.endDate, state.todayGymDay)) <= 14;
      }).length,
    [state.memberships, state.todayGymDay],
  );

  const demoOpenInvoicesCount = useMemo(
    () => state.invoices.filter((i) => i.status !== "void" && getInvoiceOutstandingMinor(i.id) > 0).length,
    [getInvoiceOutstandingMinor, state.invoices],
  );

  const previewMember = previewId ? state.members.find((m) => m.id === previewId) ?? null : null;

  const directoryActions = (
    <ViewCustomizer
      sectionKey="members"
      title="Members"
      columns={[
        { id: "phone", label: "Phone & code" },
        { id: "status", label: "Access status" },
        { id: "membershipEnd", label: "Membership end" },
        { id: "trainer", label: "Trainer" },
        { id: "outstanding", label: "Outstanding" },
      ]}
      filterOptions={[
        { value: "all", label: "All statuses" },
        { value: "active", label: "Active only" },
        { value: "frozen", label: "Frozen only" },
        { value: "scheduled", label: "Scheduled only" },
        { value: "expired", label: "Expired only" },
        { value: "none", label: "No plan" },
      ]}
      onApplyFilter={(f) => updateFilter("status", f === "all" ? null : f)}
    />
  );

  const directoryContent = (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search members"
              placeholder="Search name, phone, email, or code (e.g. M-000001)..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] py-2 pr-3 pl-9 text-sm text-[var(--color-text-primary)]"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={urlStatus}
            onChange={(e) => {
              const val = e.target.value;
              const next = new URLSearchParams(searchParams.toString());
              if (val === "all" && memView.defaultFilter === "all") next.delete("status");
              else next.set("status", val);
              const qs = next.toString();
              router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
            }}
            className="min-h-11 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="frozen">Frozen</option>
            <option value="scheduled">Scheduled</option>
            <option value="expired">Expired</option>
            <option value="none">No plan</option>
          </select>

          <select
            aria-label="Filter by trainer"
            value={urlTrainer}
            onChange={(e) => updateFilter("trainerId", e.target.value)}
            className="min-h-11 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
          >
            <option value="all">All trainers</option>
            {state.trainers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={urlRenewalDue}
              onChange={(e) => updateFilter("renewalDue", e.target.checked ? "true" : null)}
            />
            <span>Renewal due (14-day window)</span>
          </label>

          <button
            type="button"
            onClick={() => {
              setSearchInput("");
              router.push(memView.defaultFilter !== "all" ? `${pathname}?status=all` : pathname);
            }}
            className="font-medium text-[var(--color-accent-text)] hover:underline"
          >
            Clear filters
          </button>
        </div>
      </Card>

      {filtered.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No members matched the active filters.</p>
        </Card>
      ) : (
        <>
          <div tabIndex={0} role="region" aria-label="Members table" className="hidden overflow-x-auto rounded-xl border border-[var(--color-border)] glass-panel md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                <tr>
                  <th className={cn("px-5 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Member</th>
                  {!memView.hiddenColumns.includes("status") ? (
                    <th className={cn("px-4 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Status</th>
                  ) : null}
                  {!memView.hiddenColumns.includes("membershipEnd") ? (
                    <th className={cn("px-4 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Membership end</th>
                  ) : null}
                  {!memView.hiddenColumns.includes("trainer") ? (
                    <th className={cn("px-4 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Trainer</th>
                  ) : null}
                  {!memView.hiddenColumns.includes("outstanding") ? (
                    <th className={cn("px-4 text-right font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Outstanding</th>
                  ) : null}
                  <th className={cn("px-5 text-right font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {filtered.slice(0, memView.pageSize).map((m) => {
                  const status = getDerivedMemberStatus(m.id);
                  const ms = getMemberActiveMembership(m.id);
                  const trainer = getCurrentTrainerForMember(m.id);
                  const outstanding = getMemberOutstandingMinor(m.id);
                  const cellPad = memView.density === "compact" ? "py-2" : "py-3.5";
                  return (
                    <tr key={m.id} className="hover:bg-[var(--color-bg-subtle)]/40">
                      <td className={cn("px-5", cellPad)}>
                        <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline">
                          {m.firstName} {m.lastName}
                        </Link>
                        {!memView.hiddenColumns.includes("phone") ? (
                          <p className="text-xs text-[var(--color-text-secondary)]">
                            {m.memberCode} · {m.phone ?? "No phone"}
                          </p>
                        ) : null}
                      </td>
                      {!memView.hiddenColumns.includes("status") ? (
                        <td className={cn("px-4", cellPad)}>
                          <MemberStatusBadge status={status} />
                        </td>
                      ) : null}
                      {!memView.hiddenColumns.includes("membershipEnd") ? (
                        <td className={cn("tabular-nums px-4 text-xs", cellPad)}>{ms ? `${ms.startDate} → ${ms.endDate}` : "—"}</td>
                      ) : null}
                      {!memView.hiddenColumns.includes("trainer") ? (
                        <td className={cn("px-4 text-xs", cellPad)}>{trainer?.name ?? "Unassigned"}</td>
                      ) : null}
                      {!memView.hiddenColumns.includes("outstanding") ? (
                        <td className={cn("tabular-nums px-4 text-right font-medium", cellPad)}>
                          {formatMoneyMinor(outstanding, state.branch.currency)}
                        </td>
                      ) : null}
                      <td className={cn("px-5 text-right", cellPad)}>
                        <div className="inline-flex items-center justify-end gap-2">
                          <Link
                            href={`${pathname}?tab=account&memberId=${encodeURIComponent(m.id)}`}
                            className="inline-flex min-h-11 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-bg-subtle)]"
                          >
                            Account
                          </Link>
                          <button
                            type="button"
                            onClick={() => openPreview(m.id)}
                            className="min-h-11 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
                          >
                            Quick view
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 md:hidden">
            {filtered.slice(0, memView.pageSize).map((m) => {
              const status = getDerivedMemberStatus(m.id);
              const outstanding = getMemberOutstandingMinor(m.id);
              return (
                <Card key={m.id} className={memView.density === "compact" ? "space-y-1.5 p-3.5" : "space-y-2"}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-accent-text)] hover:underline">
                        {m.firstName} {m.lastName}
                      </Link>
                      {!memView.hiddenColumns.includes("phone") ? (
                        <p className="truncate text-xs text-[var(--color-text-secondary)]">
                          {m.memberCode} · {m.phone ?? "No phone"}
                        </p>
                      ) : null}
                    </div>
                    {!memView.hiddenColumns.includes("status") ? <MemberStatusBadge status={status} /> : null}
                  </div>
                  <div className="flex items-center justify-between border-t border-[var(--color-border)] pt-2 text-xs">
                    {!memView.hiddenColumns.includes("outstanding") ? (
                      <span className="tabular-nums">
                        Balance: <strong>{formatMoneyMinor(outstanding, state.branch.currency)}</strong>
                      </span>
                    ) : <span />}
                    <button
                      type="button"
                      onClick={() => openPreview(m.id)}
                      className="min-h-11 px-2 font-medium text-[var(--color-accent-text)]"
                    >
                      Quick view
                    </button>
                  </div>
                </Card>
              );
            })}
          </div>
          {filtered.length > memView.pageSize ? (
            <p className="text-center text-xs text-[var(--color-text-secondary)]">
              Showing {memView.pageSize} of {filtered.length} matching members (adjust limit in Customize).
            </p>
          ) : null}
        </>
      )}

      <Dialog.Root open={Boolean(previewId)} onOpenChange={(open) => !open && closePreview()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--color-scrim)]/40" />
          <Dialog.Content
            aria-label="Member quick view"
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-[var(--color-border)] glass-popover p-5 text-[var(--color-text-primary)] shadow-xl"
          >
            <Dialog.Description className="sr-only">
              Member quick view showing profile status, membership details, and balance summary.
            </Dialog.Description>
            {previewMember ? (
              <>
                <div className="flex items-start justify-between border-b border-[var(--color-border)] pb-3">
                  <div>
                    <Dialog.Title className="text-lg font-bold">
                      {previewMember.firstName} {previewMember.lastName}
                    </Dialog.Title>
                    <p className="text-xs text-[var(--color-text-secondary)]">{previewMember.memberCode}</p>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close drawer"
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-[var(--color-bg-subtle)]"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>

                <div className="mt-4 flex-1 space-y-3 overflow-y-auto text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Access status</span>
                    <MemberStatusBadge status={getDerivedMemberStatus(previewMember.id)} />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Phone</span>
                    <span className="truncate">{previewMember.phone ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Email</span>
                    <span className="truncate">{previewMember.email ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Outstanding balance</span>
                    <span className="tabular-nums font-semibold">
                      {formatMoneyMinor(getMemberOutstandingMinor(previewMember.id), state.branch.currency)}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-4">
                  <Button asChild variant="secondary" className="flex-1">
                    <Link href={`${pathname}?tab=enroll&memberId=${encodeURIComponent(previewMember.id)}`}>
                      Collect / Enroll
                    </Link>
                  </Button>
                  <Button asChild className="flex-1">
                    <Link href={`/members/${previewMember.id}`}>Open full profile</Link>
                  </Button>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-3">
                  <Dialog.Title className="text-base font-bold">Member not found</Dialog.Title>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close drawer"
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-[var(--color-bg-subtle)]"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>
                <p className="text-sm text-[var(--color-text-secondary)]">
                  The requested member preview could not be found in this demo workspace.
                </p>
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );

  return (
    <MembersHubFrame
      demo={true}
      directoryActions={directoryActions}
      directoryContent={directoryContent}
      renewalsBadge={demoRenewalsCount > 0 ? String(demoRenewalsCount) : undefined}
      issuesBadge={demoOpenInvoicesCount > 0 ? String(demoOpenInvoicesCount) : undefined}
    />
  );
}

export default function MembersPage() {
  const demo = isDemoMode();
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading members...</p>}>
      {demo ? <DemoMembersContent /> : <ServerMembersContent />}
    </Suspense>
  );
}
