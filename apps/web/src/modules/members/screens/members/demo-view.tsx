"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Search, X } from "lucide-react";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { MemberStatusBadge } from "../../components/member-status-badge";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useDemoStore } from "@/demo/demo-store";
import type { DerivedMemberStatus } from "@/demo/types";
import { diffDaysIso, formatMoneyMinor, formatDate } from "@/shared/lib/format";
import type { Trainer } from "@/modules/catalog";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { MembersHubFrame } from "./shared";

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
