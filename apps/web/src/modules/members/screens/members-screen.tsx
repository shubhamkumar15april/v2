"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Search, X } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { MemberStatusBadge } from "../components/member-status-badge";
import { getMember, listMembers, type MemberQuery } from "../api/members";
import { MemberAccountPanel, MemberIssuesPanel } from "../components/member-workspace-panels";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useDemoStore } from "@/demo/demo-store";
import type { DerivedMemberStatus } from "@/demo/types";
import { diffDaysIso, formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { getBranchOverview } from "@/shared/api/branch-overview";
import { listTrainers, type Trainer } from "@/modules/catalog";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { MEMBERS_MENU, SecondaryNav } from "@/shared/navigation";

type MembersTabId =
  | "directory"
  | "add"
  | "enroll"
  | "payments"
  | "attendance"
  | "renewals"
  | "plans"
  | "account"
  | "complaints"
  | "leads"
  | "issues"
  | "inactive";

const VALID_TABS = new Set<MembersTabId>([
  "directory",
  "add",
  "enroll",
  "payments",
  "attendance",
  "renewals",
  "plans",
  "account",
  "complaints",
  "leads",
  "issues",
  "inactive",
]);

/**
 * Member work that has its own page elsewhere in the app. The rail links there instead of embedding a second copy,
 * so each feature lives on one page; old ?tab= links redirect.
 */
const LINKED_PAGES: Partial<Record<MembersTabId, string>> = {
  payments: "/billing",
  attendance: "/attendance",
  renewals: "/renewals",
  plans: "/plans",
  complaints: "/complaints",
  leads: "/leads",
  inactive: "/members/inactive",
};

/** Add member for a member picked inside the workspace (enroll), or Collect payment for their dues (pay_now). */
function enrollHref(memberId: string, step?: "enroll" | "pay_now"): string {
  if (!memberId) return "/members/new";
  const id = encodeURIComponent(memberId);
  return step === "pay_now" ? `/enroll/payment?memberId=${id}` : `/members/new?memberId=${id}`;
}

const TAB_TITLES: Record<MembersTabId, { title: string; subtitle: string }> = {
  directory: { title: "Members", subtitle: "" },
  add: { title: "Add member", subtitle: "" },
  enroll: { title: "Enroll & collect", subtitle: "" },
  payments: { title: "Payments & invoices", subtitle: "" },
  plans: { title: "Membership plans", subtitle: "" },
  complaints: { title: "Complaints", subtitle: "" },
  leads: { title: "Leads", subtitle: "" },
  attendance: { title: "Attendance", subtitle: "" },
  renewals: { title: "Renewals", subtitle: "" },
  account: { title: "Member balance", subtitle: "" },
  issues: { title: "Needs attention", subtitle: "" },
  inactive: { title: "Inactive members", subtitle: "" },
};

function MembersHubFrame({
  demo,
  directoryActions,
  directoryContent,
  issuesBadge,
}: {
  demo: boolean;
  directoryActions: React.ReactNode;
  directoryContent: React.ReactNode;
  issuesBadge?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useSession();
  const { state: demoState } = useDemoStore();
  const effectiveRole = demo ? demoState.activeRole : (user?.role ?? null);
  const isDesk = effectiveRole === "owner" || effectiveRole === "manager" || effectiveRole === "reception";

  const rawTab = searchParams.get("tab") as MembersTabId | null;
  const activeTab: MembersTabId = isDesk && rawTab && VALID_TABS.has(rawTab) ? rawTab : "directory";
  const scopedMemberId = searchParams.get("memberId") ?? "";
  const rawStep = searchParams.get("step");
  const scopedStep = rawStep === "enroll" || rawStep === "pay_now" ? rawStep : undefined;

  // "Add member" has one address, /members/new; the old ?tab=add link still lands there.
  const addHref = searchParams.get("kind") === "lead" ? "/members/new?kind=lead" : "/members/new";
  const linkedRedirect =
    activeTab === "enroll"
      ? enrollHref(scopedMemberId, scopedStep)
      : activeTab === "add"
        ? addHref
        : LINKED_PAGES[activeTab];
  useEffect(() => {
    if (linkedRedirect) router.replace(linkedRedirect);
  }, [linkedRedirect, router]);

  /** Moves between workspace tabs (or to a linked page) from inside a panel, carrying the member picked there. */
  const navigateTab = (tab: MembersTabId, extra?: { memberId?: string; step?: "enroll" | "pay_now" }) => {
    const linked =
      tab === "enroll"
        ? enrollHref(extra?.memberId ?? "", extra?.step)
        : tab === "add"
          ? "/members/new"
          : LINKED_PAGES[tab];
    if (linked) {
      router.push(linked);
      return;
    }
    const next = new URLSearchParams();
    if (tab !== "directory") next.set("tab", tab);
    if (extra?.memberId) next.set("memberId", extra.memberId);
    if (extra?.step) next.set("step", extra.step);
    const qs = next.toString();
    router.push(qs ? `/members?${qs}` : "/members", { scroll: false });
  };

  const headerMeta = TAB_TITLES[activeTab];

  return (
    <div className="space-y-6">
      <PageHeader
        title={headerMeta.title}
        subtitle={headerMeta.subtitle}
        backHref={activeTab !== "directory" ? "/members" : undefined}
        relatedTo={activeTab === "issues" ? "/members?tab=issues" : undefined}
        actions={activeTab === "directory" ? <div className="flex flex-wrap gap-2">{directoryActions}</div> : undefined}
      />

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <SecondaryNav
          menu={MEMBERS_MENU}
          basePath="/members"
          audience={{ role: effectiveRole, demo }}
          tab={rawTab}
          filterLabel="Filter member tools"
          decorate={issuesBadge ? { issues: { badge: issuesBadge } } : undefined}
          hrefFor={(item) =>
            scopedMemberId && item.id === "account"
              ? `/members?tab=account&memberId=${encodeURIComponent(scopedMemberId)}`
              : undefined
          }
        />

        {/* Right Main Content Workspace */}
        <div className="w-full min-w-0 flex-1 space-y-6">
          {activeTab === "directory" ? <>{directoryContent}</> : null}

          {linkedRedirect ? (
            <p className="text-sm text-[var(--color-text-secondary)]">Opening {TAB_TITLES[activeTab].title}…</p>
          ) : null}

          {activeTab === "account" ? (
            <MemberAccountPanel
              initialMemberId={scopedMemberId}
              onCollectForMember={(memId) => navigateTab("enroll", { memberId: memId, step: "pay_now" })}
            />
          ) : null}

          {activeTab === "issues" ? (
            <MemberIssuesPanel
              onCollectForMember={(memId) => navigateTab("enroll", { memberId: memId, step: "pay_now" })}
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

/** The directory query shared by the first page and "load more". */
function directoryQuery(
  q: string,
  status: string,
  trainerId: string,
  renewalDue: boolean,
  limit: number,
  cursor: string | null,
): MemberQuery {
  return {
    q: q.trim(),
    status: status !== "all" ? status : undefined,
    trainerId: trainerId !== "all" ? trainerId : undefined,
    renewalDue,
    limit,
    cursor,
  };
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
  const [trainers, setTrainers] = useState<Trainer[]>([]);
  const [previewMember, setPreviewMember] = useState<ServerMemberDetail | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [badges, setBadges] = useState<{ issues?: string }>({});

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
      listTrainers(apiFetch),
      getBranchOverview(apiFetch).catch(() => ({ renewalsDueCount: undefined, openInvoicesCount: undefined })),
    ])
      .then(([tr, ov]) => {
        if (!active) return;
        setTrainers(tr);
        setBadges({
          issues: ov.openInvoicesCount && ov.openInvoicesCount > 0 ? String(ov.openInvoicesCount) : undefined,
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
    void listMembers(apiFetch, directoryQuery(urlQuery, urlStatus, urlTrainer, urlRenewalDue, memView.pageSize, null))
      .then((data) => {
        if (!active) return;
        setItems(data.items as ServerMemberSummary[]);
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
    void getMember(apiFetch, previewId)
      .then((data) => {
        if (active) {
          setPreviewMember(data as ServerMemberDetail);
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
    try {
      const data = await listMembers(
        apiFetch,
        directoryQuery(urlQuery, urlStatus, urlTrainer, urlRenewalDue, memView.pageSize, nextCursor),
      );
      setItems((prev) => [...prev, ...(data.items as ServerMemberSummary[])]);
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
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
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
            <span>Renewal due soon</span>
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
        <div className="@container space-y-4">
          <div
            tabIndex={0}
            role="region"
            aria-label="Members table"
            className="hidden overflow-x-auto rounded-xl border border-[var(--color-border)] glass-panel @2xl:block"
          >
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
                  <th className={cn("px-5 text-right font-medium", memView.density === "compact" ? "py-2" : "py-3")}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {items.map((m) => {
                  const cellPad = memView.density === "compact" ? "py-2" : "py-3.5";
                  return (
                    <tr key={m.id} className="hover:bg-[var(--color-bg-subtle)]/40">
                      <td className={cn("px-5", cellPad)}>
                        <Link
                          href={`/members/view?id=${m.id}`}
                          className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                        >
                          {m.displayName}
                        </Link>
                        {!memView.hiddenColumns.includes("phone") ? (
                          <p className="text-xs text-[var(--color-text-secondary)]">{m.phone ?? "No phone"}</p>
                        ) : null}
                      </td>
                      {!memView.hiddenColumns.includes("code") ? (
                        <td className={cn("px-4 font-mono text-xs text-[var(--color-text-secondary)]", cellPad)}>
                          {m.memberCode}
                        </td>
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
                            className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)]"
                          >
                            Account
                          </Link>
                          <button
                            type="button"
                            onClick={() => openPreview(m.id)}
                            className="min-h-11 whitespace-nowrap rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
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

          <div className="space-y-3 @2xl:hidden">
            {items.map((m) => (
              <Card key={m.id} className={memView.density === "compact" ? "space-y-1.5 p-3.5" : "space-y-2"}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      href={`/members/view?id=${m.id}`}
                      className="font-semibold text-[var(--color-accent-text)] hover:underline"
                    >
                      {m.displayName}
                    </Link>
                    {!memView.hiddenColumns.includes("phone") ? (
                      <p className="truncate text-xs text-[var(--color-text-secondary)]">
                        {!memView.hiddenColumns.includes("code") ? `${m.memberCode} · ` : ""}
                        {m.phone ?? "No phone"}
                      </p>
                    ) : null}
                  </div>
                  {!memView.hiddenColumns.includes("status") ? <MemberStatusBadge status={m.accessStatus} /> : null}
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
              <Button
                type="button"
                variant="secondary"
                disabled={loadingMore}
                allowOffline
                onClick={() => void loadMore()}
              >
                {loadingMore ? "Loading..." : "Load more"}
              </Button>
            </div>
          ) : null}
        </div>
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
                    <Link href={`/members/new?memberId=${encodeURIComponent(previewMember.id)}`}>Enroll</Link>
                  </Button>
                  <Button asChild className="flex-1">
                    <Link href={`/members/view?id=${previewMember.id}`}>Open full profile</Link>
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
                <p
                  className={
                    previewError
                      ? "text-sm text-[var(--color-danger-text)]"
                      : "text-sm text-[var(--color-text-secondary)]"
                  }
                >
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

  const demoOpenInvoicesCount = useMemo(
    () => state.invoices.filter((i) => i.status !== "void" && getInvoiceOutstandingMinor(i.id) > 0).length,
    [getInvoiceOutstandingMinor, state.invoices],
  );

  const previewMember = previewId ? (state.members.find((m) => m.id === previewId) ?? null) : null;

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
            <span>Renewal due soon</span>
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
        <div className="@container space-y-4">
          <div
            tabIndex={0}
            role="region"
            aria-label="Members table"
            className="hidden overflow-x-auto rounded-xl border border-[var(--color-border)] glass-panel @2xl:block"
          >
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                <tr>
                  <th className={cn("px-5 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Member</th>
                  {!memView.hiddenColumns.includes("status") ? (
                    <th className={cn("px-4 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Status</th>
                  ) : null}
                  {!memView.hiddenColumns.includes("membershipEnd") ? (
                    <th className={cn("px-4 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>
                      Membership end
                    </th>
                  ) : null}
                  {!memView.hiddenColumns.includes("trainer") ? (
                    <th className={cn("px-4 font-medium", memView.density === "compact" ? "py-2" : "py-3")}>Trainer</th>
                  ) : null}
                  {!memView.hiddenColumns.includes("outstanding") ? (
                    <th className={cn("px-4 text-right font-medium", memView.density === "compact" ? "py-2" : "py-3")}>
                      Outstanding
                    </th>
                  ) : null}
                  <th className={cn("px-5 text-right font-medium", memView.density === "compact" ? "py-2" : "py-3")}>
                    Actions
                  </th>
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
                        <Link
                          href={`/members/view?id=${m.id}`}
                          className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                        >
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
                        <td className={cn("tabular-nums whitespace-nowrap px-4 text-xs", cellPad)}>
                          {ms ? formatDate(ms.endDate) : "—"}
                        </td>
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
                            className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-bg-subtle)]"
                          >
                            Account
                          </Link>
                          <button
                            type="button"
                            onClick={() => openPreview(m.id)}
                            className="min-h-11 whitespace-nowrap rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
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

          <div className="space-y-3 @2xl:hidden">
            {filtered.slice(0, memView.pageSize).map((m) => {
              const status = getDerivedMemberStatus(m.id);
              const outstanding = getMemberOutstandingMinor(m.id);
              return (
                <Card key={m.id} className={memView.density === "compact" ? "space-y-1.5 p-3.5" : "space-y-2"}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/members/view?id=${m.id}`}
                        className="font-semibold text-[var(--color-accent-text)] hover:underline"
                      >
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
                    ) : (
                      <span />
                    )}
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
        </div>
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
                    <Link href={`/members/new?memberId=${encodeURIComponent(previewMember.id)}`}>Enroll</Link>
                  </Button>
                  <Button asChild className="flex-1">
                    <Link href={`/members/view?id=${previewMember.id}`}>Open full profile</Link>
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
      issuesBadge={demoOpenInvoicesCount > 0 ? String(demoOpenInvoicesCount) : undefined}
    />
  );
}

export default function MembersScreen() {
  const demo = isDemoMode();
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading members...</p>}>
      {demo ? <DemoMembersContent /> : <ServerMembersContent />}
    </Suspense>
  );
}
