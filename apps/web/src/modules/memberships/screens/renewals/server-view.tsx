"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { ATTENDANCE_MENU, SecondaryLayout } from "@/shared/navigation";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { useApiPages } from "@/shared/api/use-api-read";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import {
  closeFollowUp,
  createFollowUp,
  listRenewals,
  renewalsWorkspaceUrl,
  type RenewalsWorkspace,
} from "@/modules/leads";
import { getInitials } from "./shared";
import { RetentionTools } from "./retention-tools";
import { formatStatus, formatDate } from "@/shared/lib/format";

export function ServerRenewalsView() {
  const { apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const renView = getSectionView("renewals");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [manualWindowDays, setManualWindowDays] = useState<number | null>(null);
  const windowDays = manualWindowDays ?? (Number(renView.defaultFilter) || 14);
  const [selectedMsId, setSelectedMsId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState("contacted");
  const [note, setNote] = useState("");
  const [followUpOn, setFollowUpOn] = useState("");
  const [closePreviousOpen, setClosePreviousOpen] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const query = { window: windowDays, limit: renView.pageSize, q: debouncedSearch || undefined };
  const screen = useScreenRead<RenewalsWorkspace>(renewalsWorkspaceUrl(query), "renewals");
  const renewals = useApiPages(
    `renewals/${windowDays}/${renView.pageSize}/${debouncedSearch}`,
    screen.pages("renewals", (api, cursor) => listRenewals(api, { ...query, cursor }), { main: true }),
    "Failed to load renewals.",
    { keepPrevious: true },
  );

  const handleLogFollowUp = async (e: React.FormEvent, membershipId: string) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await createFollowUp(apiFetch, membershipId, {
        outcome,
        note: note.trim(),
        followUpOn: followUpOn.trim() || null,
        closePreviousOpen,
      });
      setNote("");
      setFollowUpOn("");
      setSelectedMsId(null);
      setFeedback("Renewal follow-up recorded.");
      await renewals.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to record follow-up.");
    }
  };

  const handleCloseFollowUp = async (membershipId: string, followUpId: string) => {
    setError(null);
    setFeedback(null);
    try {
      await closeFollowUp(apiFetch, membershipId, followUpId);
      setFeedback("Open follow-up closed.");
      await renewals.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to close follow-up.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Renewals"
        subtitle="A daily follow-up queue for expired and expiring memberships."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ViewCustomizer
              sectionKey="renewals"
              title="Renewals"
              columns={[
                { id: "memberCode", label: "Member code" },
                { id: "expiry", label: "Expiry date" },
              ]}
            />
          </div>
        }
      />
      <SecondaryLayout menu={ATTENDANCE_MENU} basePath="/attendance">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            aria-label="Search renewals by member"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search member name or code…"
            className="field field-sm w-full sm:w-64"
          />
          <label className="flex items-center gap-2 text-xs font-medium text-[var(--color-text-secondary)]">
            <span>Window</span>
            <select
              value={windowDays}
              onChange={(e) => setManualWindowDays(Number(e.target.value))}
              className="field field-sm"
            >
              <option value={7}>±7 days</option>
              <option value={14}>±14 days</option>
              <option value={30}>±30 days</option>
            </select>
          </label>
        </div>
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
          >
            {error}
          </p>
        ) : null}
        {feedback ? (
          <p
            role="status"
            className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]"
          >
            {feedback}
          </p>
        ) : null}

        <ReadSection read={renewals} label="renewals" placeholderClassName="min-h-64">
          {({ items }) =>
            items.length === 0 ? (
              <Card>
                <p className="text-sm text-[var(--color-text-secondary)]">No renewals currently due in this window.</p>
              </Card>
            ) : (
              <Card className="p-0">
                <div tabIndex={0} role="region" aria-label="Renewals due table" className="overflow-x-auto">
                  <table className="data-table data-table-flush">
                    <thead>
                      <tr>
                        <th>Member</th>
                        {!renView.hiddenColumns.includes("expiry") ? <th>Expiry</th> : null}
                        <th>Status</th>
                        <th>Last follow-up</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((r) => {
                        const cellPad = renView.density === "compact" ? "py-2" : "";
                        return (
                          <React.Fragment key={r.membershipId}>
                            <tr>
                              <td className={cellPad}>
                                <div className="flex items-center gap-3">
                                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent-soft)] text-xs font-bold text-[var(--color-accent-text)]">
                                    {getInitials(r.memberName)}
                                  </span>
                                  <div>
                                    <Link
                                      href={`/members/view?id=${r.memberId}`}
                                      className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                                    >
                                      {r.memberName}
                                    </Link>
                                    {!renView.hiddenColumns.includes("memberCode") ? (
                                      <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                                        {r.memberCode}
                                      </p>
                                    ) : null}
                                  </div>
                                </div>
                              </td>
                              {!renView.hiddenColumns.includes("expiry") ? (
                                <td className={cn("tabular-nums text-[var(--color-text-primary)]", cellPad)}>
                                  {formatDate(r.endDate)}
                                </td>
                              ) : null}
                              <td className={cellPad}>
                                <StatusBadge
                                  tone={r.status === "active" ? "active" : "warning"}
                                  label={formatStatus(r.status)}
                                />
                              </td>
                              <td className={cn("text-[var(--color-text-secondary)]", cellPad)}>
                                {r.openFollowUp ? (
                                  <span className="capitalize text-[var(--color-text-primary)]">
                                    {formatStatus(r.openFollowUp.outcome)}
                                    {r.openFollowUp.followUpOn ? ` · ${r.openFollowUp.followUpOn}` : ""}
                                  </span>
                                ) : (
                                  "Not contacted"
                                )}
                              </td>
                              <td className={cn("text-right", cellPad)}>
                                <div className="inline-flex flex-wrap justify-end gap-2">
                                  {r.openFollowUp ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => void handleCloseFollowUp(r.membershipId, r.openFollowUp!.id)}
                                    >
                                      Close follow-up
                                    </Button>
                                  ) : null}
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                      setSelectedMsId((prev) => {
                                        const next = prev === r.membershipId ? null : r.membershipId;
                                        if (next !== prev) {
                                          setOutcome("contacted");
                                          setNote("");
                                          setFollowUpOn("");
                                          setClosePreviousOpen(true);
                                        }
                                        return next;
                                      });
                                    }}
                                  >
                                    {selectedMsId === r.membershipId ? "Hide form" : "Log follow-up"}
                                  </Button>
                                  <Button asChild size="sm" variant="secondary">
                                    <Link href={`/members/view?id=${r.memberId}`}>Renew</Link>
                                  </Button>
                                </div>
                              </td>
                            </tr>
                            {selectedMsId === r.membershipId ? (
                              <tr>
                                <td
                                  colSpan={renView.hiddenColumns.includes("expiry") ? 4 : 5}
                                  className="bg-[var(--color-bg-subtle)]/60"
                                >
                                  <form
                                    onSubmit={(e) => void handleLogFollowUp(e, r.membershipId)}
                                    className="grid gap-3 @xl:grid-cols-4"
                                  >
                                    <div>
                                      <label
                                        htmlFor={`fu-outcome-${r.membershipId}`}
                                        className="mb-1 block text-xs font-medium"
                                      >
                                        Outcome
                                      </label>
                                      <select
                                        id={`fu-outcome-${r.membershipId}`}
                                        value={outcome}
                                        onChange={(e) => setOutcome(e.target.value)}
                                        className="field w-full"
                                      >
                                        <option value="contacted">Contacted</option>
                                        <option value="will_renew">Will renew</option>
                                        <option value="declined">Declined</option>
                                        <option value="no_response">No response</option>
                                      </select>
                                    </div>
                                    <div>
                                      <label
                                        htmlFor={`fu-date-${r.membershipId}`}
                                        className="mb-1 block text-xs font-medium"
                                      >
                                        Follow-up date
                                      </label>
                                      <input
                                        id={`fu-date-${r.membershipId}`}
                                        type="date"
                                        value={followUpOn}
                                        onChange={(e) => setFollowUpOn(e.target.value)}
                                        className="field w-full"
                                      />
                                    </div>
                                    <div className="@xl:col-span-2">
                                      <label
                                        htmlFor={`fu-note-${r.membershipId}`}
                                        className="mb-1 block text-xs font-medium"
                                      >
                                        Note
                                      </label>
                                      <input
                                        id={`fu-note-${r.membershipId}`}
                                        value={note}
                                        onChange={(e) => setNote(e.target.value)}
                                        placeholder="Call outcome or renewal plan"
                                        className="field w-full"
                                      />
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 @xl:col-span-4">
                                      <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs">
                                        <input
                                          type="checkbox"
                                          checked={closePreviousOpen}
                                          onChange={(e) => setClosePreviousOpen(e.target.checked)}
                                          className="h-4 w-4"
                                        />
                                        <span>Close previous open follow-up automatically</span>
                                      </label>
                                      <Button type="submit">Save follow-up</Button>
                                    </div>
                                  </form>
                                </td>
                              </tr>
                            ) : null}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <LoadMore
                  read={renewals}
                  label="Load more renewals"
                  className="border-t border-[var(--color-border)] p-4"
                />
              </Card>
            )
          }
        </ReadSection>

        <RetentionTools screen={screen} />
      </SecondaryLayout>
    </div>
  );
}
