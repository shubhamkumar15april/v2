"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Search, X } from "lucide-react";
import { Card } from "@/shared/ui/card";
import { MemberStatusBadge } from "../../components/member-status-badge";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useDemoStore } from "@/demo/demo-store";
import { diffDaysIso, formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { LapsedMemberAction } from "../../components/lapsed-member-action";
import { NotVisitingMembers } from "../../components/not-visiting-members";
import { StatusFilterSelect } from "../../components/status-filter-select";
import { DEFAULT_STATUS_OPTIONS, NOT_VISITING, matchesStatus } from "../../lib/status-filter";
import { MembersHubFrame, QuickViewActions } from "./shared";
import { memberSearchPlaceholder, seesContactDetails } from "../../lib/contact-details";
import { Button } from "@/shared/ui/button";

/* -------------------------------------------------------------------------- */
/* DEMO MODE DIRECTORY + HUB WRAPPER                                          */
/* -------------------------------------------------------------------------- */

export function DemoMembersContent() {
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

  const showContact = seesContactDetails(state.activeRole);

  const urlQuery = searchParams.get("q") ?? "";
  const urlStatusParam = searchParams.get("status");
  const defaultMemFilter = memView.defaultFilter;
  const urlStatus = useMemo(() => urlStatusParam ?? defaultMemFilter ?? "all", [urlStatusParam, defaultMemFilter]);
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
      if (!matchesStatus(urlStatus, derived)) return false;
      // As on the server: members who left show up in a search or under their own filter.
      if (m.status === "inactive" && urlStatus === "all" && !q) return false;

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
        (showContact && ((m.phone ?? "").toLowerCase().includes(q) || (m.email ?? "").toLowerCase().includes(q)))
      );
    });
  }, [
    state.members,
    state.todayGymDay,
    showContact,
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
        { id: "phone", label: showContact ? "Phone & code" : "Code" },
        { id: "status", label: "Access status" },
        { id: "membershipEnd", label: "Membership end" },
        { id: "trainer", label: "Trainer" },
        { id: "outstanding", label: "Outstanding" },
      ]}
      filterOptions={DEFAULT_STATUS_OPTIONS}
      onApplyFilter={(f) => updateFilter("status", f === "all" ? null : f)}
    />
  );

  const directoryContent = (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-3 @2xl:grid-cols-4">
          <div className="relative @2xl:col-span-2">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search members"
              placeholder={memberSearchPlaceholder(state.activeRole)}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="field w-full pr-3 pl-9"
            />
          </div>

          <StatusFilterSelect
            value={urlStatus}
            isDesk={state.activeRole !== "trainer"}
            onChange={(val) => {
              const next = new URLSearchParams(searchParams.toString());
              if (val === "all" && memView.defaultFilter === "all") next.delete("status");
              else next.set("status", val);
              const qs = next.toString();
              router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
            }}
          />

          <select
            aria-label="Filter by trainer"
            disabled={urlStatus === NOT_VISITING}
            value={urlTrainer}
            onChange={(e) => updateFilter("trainerId", e.target.value)}
            className="field"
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
              disabled={urlStatus === NOT_VISITING}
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

      {urlStatus === NOT_VISITING ? (
        <NotVisitingMembers query={urlQuery} />
      ) : filtered.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No members matched the active filters.</p>
        </Card>
      ) : (
        <div className="@container space-y-4">
          <div
            tabIndex={0}
            role="region"
            aria-label="Members table"
            className="hidden overflow-x-auto rounded-2xl border border-[var(--color-border)] glass-panel @2xl:block"
          >
            <table className="data-table data-table-flush">
              <thead>
                <tr>
                  <th>Member</th>
                  {!memView.hiddenColumns.includes("status") ? <th>Status</th> : null}
                  {!memView.hiddenColumns.includes("membershipEnd") ? <th>Membership end</th> : null}
                  {!memView.hiddenColumns.includes("trainer") ? <th>Trainer</th> : null}
                  {!memView.hiddenColumns.includes("outstanding") ? <th className="text-right">Outstanding</th> : null}
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, memView.pageSize).map((m) => {
                  const status = getDerivedMemberStatus(m.id);
                  const ms = getMemberActiveMembership(m.id);
                  const trainer = getCurrentTrainerForMember(m.id);
                  const outstanding = getMemberOutstandingMinor(m.id);
                  const cellPad = memView.density === "compact" ? "py-2" : "";
                  return (
                    <tr key={m.id}>
                      <td className={cellPad}>
                        <Link
                          href={`/members/view?id=${m.id}`}
                          className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                        >
                          {m.firstName} {m.lastName}
                        </Link>
                        {!memView.hiddenColumns.includes("phone") ? (
                          <p className="text-xs text-[var(--color-text-secondary)]">
                            {m.memberCode}
                            {showContact ? ` · ${m.phone ?? "No phone"}` : ""}
                          </p>
                        ) : null}
                      </td>
                      {!memView.hiddenColumns.includes("status") ? (
                        <td className={cellPad}>
                          <MemberStatusBadge status={status} />
                        </td>
                      ) : null}
                      {!memView.hiddenColumns.includes("membershipEnd") ? (
                        <td className={cn("tabular-nums whitespace-nowrap", cellPad)}>
                          {ms ? formatDate(ms.endDate) : "—"}
                        </td>
                      ) : null}
                      {!memView.hiddenColumns.includes("trainer") ? (
                        <td className={cellPad}>{trainer?.name ?? "Unassigned"}</td>
                      ) : null}
                      {!memView.hiddenColumns.includes("outstanding") ? (
                        <td className={cn("tabular-nums text-right font-medium", cellPad)}>
                          {formatMoneyMinor(outstanding, state.branch.currency)}
                        </td>
                      ) : null}
                      <td className={cn("text-right", cellPad)}>
                        <div className="inline-flex items-center justify-end gap-2">
                          {state.activeRole !== "trainer" ? (
                            <LapsedMemberAction memberId={m.id} status={status} />
                          ) : null}
                          <Button asChild size="sm" variant="secondary">
                            <Link href={`${pathname}?tab=account&memberId=${encodeURIComponent(m.id)}`}>Account</Link>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            allowOffline
                            className="whitespace-nowrap"
                            onClick={() => openPreview(m.id)}
                          >
                            Quick view
                          </Button>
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
                <Card key={m.id} className={memView.density === "compact" ? "space-y-1.5 p-4" : "space-y-2"}>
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
                          {m.memberCode}
                          {showContact ? ` · ${m.phone ?? "No phone"}` : ""}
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
                    {state.activeRole !== "trainer" ? <LapsedMemberAction memberId={m.id} status={status} /> : null}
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
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-[var(--color-border)] glass-popover p-5 text-[var(--color-text-primary)]"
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
                  {showContact ? (
                    <>
                      <div className="flex items-center justify-between gap-3">
                        <span className="shrink-0 text-[var(--color-text-secondary)]">Phone</span>
                        <span className="truncate">{previewMember.phone ?? "—"}</span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="shrink-0 text-[var(--color-text-secondary)]">Email</span>
                        <span className="truncate">{previewMember.email ?? "—"}</span>
                      </div>
                    </>
                  ) : null}
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Outstanding balance</span>
                    <span className="tabular-nums font-semibold">
                      {formatMoneyMinor(getMemberOutstandingMinor(previewMember.id), state.branch.currency)}
                    </span>
                  </div>
                </div>

                <QuickViewActions
                  memberId={previewMember.id}
                  accessStatus={getDerivedMemberStatus(previewMember.id)}
                  outstandingMinor={getMemberOutstandingMinor(previewMember.id)}
                  canCollect={state.activeRole !== "trainer"}
                />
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
