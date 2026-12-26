"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Search, X } from "lucide-react";
import { Card } from "@/shared/ui/card";
import { MemberStatusBadge } from "../../components/member-status-badge";
import {
  getMember,
  listMembers,
  membersWorkspaceUrl,
  type MemberQuery,
  type MembersWorkspace,
} from "../../api/members";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import type { DerivedMemberStatus } from "@/demo/types";
import { formatMoneyMinor } from "@/shared/lib/format";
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
import { memberSearchPlaceholder, seesContactDetails } from "../../lib/contact-details";
import { Button } from "@/shared/ui/button";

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

export function ServerMembersContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { authenticated, apiFetch, user } = useSession();
  const canCollect = user?.role !== "trainer";
  const showContact = seesContactDetails(user?.role);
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

  const directoryActions = (
    <ViewCustomizer
      sectionKey="members"
      title="Members"
      columns={[
        ...(showContact ? [{ id: "phone", label: "Phone" }] : []),
        { id: "code", label: "Member code" },
        { id: "status", label: "Access status" },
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
              placeholder={memberSearchPlaceholder(user?.role)}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="field w-full pr-3 pl-9"
            />
          </div>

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

          <select
            aria-label="Filter by trainer"
            disabled={urlStatus === NOT_VISITING}
            value={urlTrainer}
            onChange={(e) => updateFilter("trainerId", e.target.value)}
            className="field"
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
      ) : (
        <ReadSection read={directory} label="members" placeholderClassName="min-h-64">
          {() =>
            items.length === 0 ? (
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
                        {!memView.hiddenColumns.includes("code") ? <th>Code</th> : null}
                        {!memView.hiddenColumns.includes("status") ? <th>Status</th> : null}
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((m) => {
                        const cellPad = memView.density === "compact" ? "py-2" : "";
                        return (
                          <tr key={m.id}>
                            <td className={cellPad}>
                              <Link
                                href={`/members/view?id=${m.id}`}
                                className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                              >
                                {m.displayName}
                              </Link>
                              {showContact && !memView.hiddenColumns.includes("phone") ? (
                                <p className="text-xs text-[var(--color-text-secondary)]">{m.phone ?? "No phone"}</p>
                              ) : null}
                            </td>
                            {!memView.hiddenColumns.includes("code") ? (
                              <td className={cn("tabular-nums text-[var(--color-text-secondary)]", cellPad)}>
                                {m.memberCode}
                              </td>
                            ) : null}
                            {!memView.hiddenColumns.includes("status") ? (
                              <td className={cellPad}>
                                <MemberStatusBadge status={m.accessStatus} />
                              </td>
                            ) : null}
                            <td className={cn("text-right", cellPad)}>
                              <div className="inline-flex items-center gap-1.5">
                                {canCollect ? <LapsedMemberAction memberId={m.id} status={m.accessStatus} /> : null}
                                <Button asChild size="sm" variant="secondary">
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
                </div>

                <div className="space-y-3 @2xl:hidden">
                  {items.map((m) => (
                    <Card key={m.id} className={memView.density === "compact" ? "space-y-1.5 p-4" : "space-y-2"}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            href={`/members/view?id=${m.id}`}
                            className="font-semibold text-[var(--color-accent-text)] hover:underline"
                          >
                            {m.displayName}
                          </Link>
                          {!showContact ? (
                            !memView.hiddenColumns.includes("code") ? (
                              <p className="truncate text-xs text-[var(--color-text-secondary)]">{m.memberCode}</p>
                            ) : null
                          ) : !memView.hiddenColumns.includes("phone") ? (
                            <p className="truncate text-xs text-[var(--color-text-secondary)]">
                              {!memView.hiddenColumns.includes("code") ? `${m.memberCode} · ` : ""}
                              {m.phone ?? "No phone"}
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
                        {canCollect ? <LapsedMemberAction memberId={m.id} status={m.accessStatus} /> : null}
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

                <LoadMore read={directory} label="Load more" />
              </div>
            )
          }
        </ReadSection>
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
      issuesBadge={openInvoices ? String(openInvoices) : undefined}
    />
  );
}
