"use client";

import { useCan } from "@/shared/auth/access";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Avatar } from "@/shared/ui/avatar";
import { Card } from "@/shared/ui/card";
import { MemberStatusBadge } from "../../components/member-status-badge";
import {
  getMember,
  listMembers,
  membersWorkspaceUrl,
  type MemberListItem,
  type MemberQuery,
  type MembersWorkspace,
} from "../../api/members";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import type { DerivedMemberStatus } from "@/demo/types";
import { formatDate, formatMoneyMinor } from "@/shared/lib/format";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { getBranchOverview } from "@/shared/api/branch-overview";
import { useApiPages, useApiRead } from "@/shared/api/use-api-read";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { listTrainerPage, listTrainers } from "@/modules/catalog";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { LapsedMemberAction } from "../../components/lapsed-member-action";
import { NotVisitingMembers } from "../../components/not-visiting-members";
import { StatusFilterSelect } from "../../components/status-filter-select";
import { DEFAULT_STATUS_OPTIONS, NOT_VISITING } from "../../lib/status-filter";
import { MembersHubFrame, QuickViewActions } from "./shared";
import { memberSearchPlaceholder } from "../../lib/contact-details";
import { Button } from "@/shared/ui/button";
import { TableRegion } from "@/shared/ui/table-region";
import { NoMatches } from "@/shared/ui/empty-state";
import { FilterBar, SearchField, FilterSelect, FilterCheck } from "@/shared/ui/filter-bar";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { SkeletonLines } from "@/shared/ui/skeleton";
import { useReturnFocus } from "@/shared/ui/return-focus";

/* -------------------------------------------------------------------------- */
/* SERVER MODE DIRECTORY + HUB WRAPPER                                        */
/* -------------------------------------------------------------------------- */

type ServerMemberSummary = MemberListItem & { accessStatus: DerivedMemberStatus };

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

export function ServerMembersContent() {
  const returnFocus = useReturnFocus();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { authenticated, apiFetch } = useSession();
  const can = useCan();
  const canCollect = can("payments.collect");
  const showContact = can("members.read_all");
  const { currency } = useBranchProfile();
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
  // The directory does not wait for the trainer names or the badge, and a failure in one leaves the others working.
  const screen = useScreenRead<MembersWorkspace>(
    membersWorkspaceUrl(directoryQuery(urlQuery, urlStatus, urlTrainer, urlRenewalDue, memView.pageSize, null)),
    "members",
  );
  const directory = useApiPages(
    urlStatus === NOT_VISITING
      ? null
      : `members/${JSON.stringify([urlQuery, urlStatus, urlTrainer, urlRenewalDue, memView.pageSize])}`,
    screen.pages(
      "members",
      (api, cursor) =>
        listMembers(api, directoryQuery(urlQuery, urlStatus, urlTrainer, urlRenewalDue, memView.pageSize, cursor)),
      { main: true },
    ),
    "Failed to load members.",
    { keepPrevious: true },
  );
  const items = directory.items as ServerMemberSummary[];
  // Desk-only reads: trainers do not send them. "Not visiting" has its own list and no trainer filter.
  const visiting = urlStatus !== NOT_VISITING;
  const trainers =
    useApiRead(
      canCollect && visiting ? "members/trainers" : null,
      (api) => listTrainers(api, screen.pages("trainers", listTrainerPage)),
      "Could not load trainers.",
    ).data ?? [];
  const openInvoices = useApiRead(
    canCollect ? "members/issues-badge" : null,
    visiting ? screen.feed("overview", getBranchOverview) : getBranchOverview,
    "Could not load the open invoice count.",
  ).data?.openInvoicesCount;
  const [previewMember, setPreviewMember] = useState<ServerMemberDetail | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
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

  const showOutstanding = canCollect && !memView.hiddenColumns.includes("outstanding");
  const balance = (minor: number | null | undefined) => (minor == null ? "—" : formatMoneyMinor(minor, currency));

  const directoryActions = (
    <ViewCustomizer
      sectionKey="members"
      title="Members"
      columns={[
        { id: "phone", label: showContact ? "Phone & code" : "Code" },
        { id: "status", label: "Access status" },
        { id: "membershipEnd", label: "Membership end" },
        { id: "trainer", label: "Trainer" },
        ...(canCollect ? [{ id: "outstanding", label: "Outstanding" }] : []),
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
          placeholder={memberSearchPlaceholder(showContact)}
          value={searchInput}
          onChange={setSearchInput}
        />
        <StatusFilterSelect
          value={urlStatus}
          isDesk={canCollect}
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
          {trainers.map((t) => (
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
      ) : (
        <ReadSection read={directory} label="members" rows={8} avatars placeholderClassName="min-h-64">
          {() =>
            items.length === 0 ? (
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
                        {showOutstanding ? <th className="text-right">Outstanding</th> : null}
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((m) => {
                        const cellPad = memView.density === "compact" ? "py-2" : "";
                        return (
                          <tr key={m.id}>
                            <td className={cellPad}>
                              <div className="flex items-center gap-3">
                                <Avatar name={m.displayName} className="hidden @3xl:flex" />
                                <div className="min-w-0">
                                  <Link
                                    href={`/members/view?id=${m.id}`}
                                    className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                                  >
                                    {m.displayName}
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
                                <MemberStatusBadge status={m.accessStatus} />
                              </td>
                            ) : null}
                            {!memView.hiddenColumns.includes("membershipEnd") ? (
                              <td className={cn("tabular-nums whitespace-nowrap", cellPad)}>
                                {formatDate(m.membershipEndsOn)}
                              </td>
                            ) : null}
                            {!memView.hiddenColumns.includes("trainer") ? (
                              <td className={cellPad}>{m.trainerName ?? "Unassigned"}</td>
                            ) : null}
                            {showOutstanding ? (
                              <td className={cn("tabular-nums text-right font-medium", cellPad)}>
                                {balance(m.outstandingMinor)}
                              </td>
                            ) : null}
                            <td className={cn("text-right", cellPad)}>
                              <div className="inline-flex flex-col gap-1.5 @4xl:flex-row @4xl:items-center @4xl:justify-end @4xl:gap-2">
                                {canCollect ? <LapsedMemberAction memberId={m.id} status={m.accessStatus} /> : null}
                                <Button asChild size="sm" variant="ghost">
                                  <Link href={`${pathname}?tab=account&memberId=${encodeURIComponent(m.id)}`}>
                                    Account
                                  </Link>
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
                  {items.map((m) => (
                    <li key={m.id} className={cn("flex gap-3", memView.density === "compact" ? "py-2" : "py-3")}>
                      <Avatar name={m.displayName} className="mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <Link
                            href={`/members/view?id=${m.id}`}
                            className="min-w-0 truncate font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                          >
                            {m.displayName}
                          </Link>
                          {!memView.hiddenColumns.includes("status") ? (
                            <MemberStatusBadge status={m.accessStatus} />
                          ) : null}
                        </div>
                        {!memView.hiddenColumns.includes("phone") ? (
                          <p className="truncate text-xs text-[var(--color-text-secondary)] tabular-nums">
                            {m.memberCode}
                            {showContact ? ` · ${m.phone ?? "No phone"}` : ""}
                          </p>
                        ) : null}
                        <div className="-mb-2 flex items-center justify-between gap-2 text-sm">
                          <Link
                            href={`${pathname}?tab=account&memberId=${encodeURIComponent(m.id)}`}
                            className={cn(
                              "inline-flex min-h-11 items-center font-medium tabular-nums hover:text-[var(--color-accent-text)]",
                              showOutstanding && (m.outstandingMinor ?? 0) > 0
                                ? "text-[var(--color-warning-text)]"
                                : "text-[var(--color-text-secondary)]",
                            )}
                          >
                            {showOutstanding ? `Balance: ${balance(m.outstandingMinor)}` : "Account"}
                          </Link>
                          {canCollect ? <LapsedMemberAction memberId={m.id} status={m.accessStatus} /> : null}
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
                  ))}
                </ul>

                <LoadMore read={directory} label="Load more members" count={items.length} />
              </div>
            )
          }
        </ReadSection>
      )}

      <Dialog.Root open={Boolean(previewId)} onOpenChange={(open) => !open && closePreview()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--color-scrim)]/40" />
          <Dialog.Content
            {...returnFocus}
            aria-label="Member quick view"
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-[var(--color-border)] glass-popover p-5 text-[var(--color-text-primary)]"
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
                  {canCollect ? (
                    <div className="flex items-center justify-between gap-3">
                      <span className="shrink-0 text-[var(--color-text-secondary)]">Outstanding balance</span>
                      <span className="tabular-nums font-semibold">
                        {formatMoneyMinor(previewMember.outstandingMinor, previewMember.currency)}
                      </span>
                    </div>
                  ) : null}
                </div>

                <QuickViewActions
                  memberId={previewMember.id}
                  accessStatus={previewMember.accessStatus}
                  outstandingMinor={previewMember.outstandingMinor}
                  canCollect={canCollect}
                />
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
                {previewError ? (
                  <p className="text-sm text-[var(--color-danger-text)]">{previewError}</p>
                ) : (
                  <SkeletonLines label="member preview" lines={5} />
                )}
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
      issuesBadge={openInvoices ? String(openInvoices) : undefined}
    />
  );
}
