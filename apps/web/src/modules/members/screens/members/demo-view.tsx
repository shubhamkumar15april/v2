"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Avatar } from "@/shared/ui/avatar";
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
import { TableRegion } from "@/shared/ui/table-region";
import { ListFooter, useShownRows } from "@/shared/ui/list-footer";
import { NoMatches } from "@/shared/ui/empty-state";
import { FilterBar, SearchField, FilterSelect, FilterCheck } from "@/shared/ui/filter-bar";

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

  const shownMembers = useShownRows(filtered, memView.pageSize);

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

  const filtersActive = Boolean(searchInput.trim()) || urlStatus !== "all" || urlTrainer !== "all" || urlRenewalDue;
  const clearFilters = () => {
    setSearchInput("");
    router.push(memView.defaultFilter !== "all" ? `${pathname}?status=all` : pathname, { scroll: false });
  };

  const directoryContent = (
    <Card className="space-y-4">
      <FilterBar active={filtersActive} onClear={clearFilters} view={directoryActions}>
        <SearchField
          label="Search members"
          placeholder={memberSearchPlaceholder(state.activeRole)}
          value={searchInput}
          onChange={setSearchInput}
        />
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
        <FilterSelect
          label="Trainer"
          name="Filter by trainer"
          neutral="all"
          disabled={urlStatus === NOT_VISITING}
          value={urlTrainer}
          onChange={(id) => updateFilter("trainerId", id)}
        >
          <option value="all">All trainers</option>
          {state.trainers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </FilterSelect>
        <FilterCheck
          label="Renewal due soon"
          disabled={urlStatus === NOT_VISITING}
          checked={urlRenewalDue}
          onChange={(on) => updateFilter("renewalDue", on ? "true" : null)}
        />
      </FilterBar>

      {urlStatus === NOT_VISITING ? (
        <NotVisitingMembers query={urlQuery} />
      ) : filtered.length === 0 ? (
        <NoMatches what="members" active={filtersActive} onClear={clearFilters} />
      ) : (
        <div className="@container space-y-4">
          <TableRegion label="Members table" className="hidden @2xl:block">
            <table className="data-table">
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
                {shownMembers.rows.map((m) => {
                  const status = getDerivedMemberStatus(m.id);
                  const ms = getMemberActiveMembership(m.id);
                  const trainer = getCurrentTrainerForMember(m.id);
                  const outstanding = getMemberOutstandingMinor(m.id);
                  const cellPad = memView.density === "compact" ? "py-2" : "";
                  return (
                    <tr key={m.id}>
                      <td className={cellPad}>
                        <div className="flex items-center gap-3">
                          <Avatar name={`${m.firstName} ${m.lastName}`} className="hidden @3xl:flex" />
                          <div className="min-w-0">
                            <Link
                              href={`/members/view?id=${m.id}`}
                              className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                            >
                              {m.firstName} {m.lastName}
                            </Link>
                            {!memView.hiddenColumns.includes("phone") ? (
                              <p className="text-xs text-[var(--color-text-secondary)] tabular-nums">
                                {m.memberCode}
                                {showContact ? ` · ${m.phone ?? "No phone"}` : ""}
                              </p>
                            ) : null}
                          </div>
                        </div>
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
                        <div className="inline-flex flex-col gap-1.5 @4xl:flex-row @4xl:items-center @4xl:justify-end @4xl:gap-2">
                          {state.activeRole !== "trainer" ? (
                            <LapsedMemberAction memberId={m.id} status={status} />
                          ) : null}
                          <Button asChild size="sm" variant="ghost">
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
          </TableRegion>

          <ul className="divide-y divide-[var(--color-border)] @2xl:hidden">
            {shownMembers.rows.map((m) => {
              const status = getDerivedMemberStatus(m.id);
              const outstanding = getMemberOutstandingMinor(m.id);
              const name = `${m.firstName} ${m.lastName}`;
              return (
                <li key={m.id} className={cn("flex gap-3", memView.density === "compact" ? "py-2" : "py-3")}>
                  <Avatar name={name} className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/members/view?id=${m.id}`}
                        className="min-w-0 truncate font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                      >
                        {name}
                      </Link>
                      {!memView.hiddenColumns.includes("status") ? <MemberStatusBadge status={status} /> : null}
                    </div>
                    {!memView.hiddenColumns.includes("phone") ? (
                      <p className="truncate text-xs text-[var(--color-text-secondary)] tabular-nums">
                        {m.memberCode}
                        {showContact ? ` · ${m.phone ?? "No phone"}` : ""}
                      </p>
                    ) : null}
                    <div className="-mb-2 flex items-center justify-between gap-2 text-sm">
                      {!memView.hiddenColumns.includes("outstanding") ? (
                        <span
                          className={cn(
                            "tabular-nums",
                            outstanding > 0
                              ? "font-medium text-[var(--color-warning-text)]"
                              : "text-[var(--color-text-secondary)]",
                          )}
                        >
                          Balance: {formatMoneyMinor(outstanding, state.branch.currency)}
                        </span>
                      ) : (
                        <span />
                      )}
                      {state.activeRole !== "trainer" ? <LapsedMemberAction memberId={m.id} status={status} /> : null}
                      <button
                        type="button"
                        onClick={() => openPreview(m.id)}
                        className="-mr-2 min-h-11 px-2 font-medium text-[var(--color-accent-text)]"
                      >
                        Quick view
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <ListFooter {...shownMembers.footer} label="Show more members" />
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
    </Card>
  );

  return (
    <MembersHubFrame
      directoryContent={directoryContent}
      issuesBadge={demoOpenInvoicesCount > 0 ? String(demoOpenInvoicesCount) : undefined}
    />
  );
}
