"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { useApiPages, useApiRead } from "@/shared/api/use-api-read";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { listInvoices } from "@/modules/billing";
import { listBiometricMappings, resyncBiometricMapping } from "@/modules/biometrics";
import { listDeletionRequests } from "../../api/members";
import { StatusBadge } from "@/shared/ui/status-badge";

/* -------------------------------------------------------------------------- */
/* 5. HANDLE MEMBER ISSUES                                                    */
/* -------------------------------------------------------------------------- */

const queueSize = 20;

interface OverdueInvoice {
  id: string;
  number: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  outstandingMinor: number;
  currency: string;
  dueDate: string;
}

export function MemberIssuesPanel({
  onCollectForMember,
  onOpenAccount,
}: {
  onCollectForMember: (memberId: string) => void;
  onOpenAccount: (memberId: string) => void;
}) {
  const demo = isDemoMode();
  const { user, apiFetch } = useSession();
  const { state: demoState, getInvoiceOutstandingMinor } = useDemoStore();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isManagement = !demo && (user?.role === "owner" || user?.role === "manager");
  const isOwner = !demo && user?.role === "owner";

  const demoOverdueInvoices = useMemo(() => {
    if (!demo) return [];
    return demoState.invoices
      .filter((i) => i.status !== "void")
      .map((i) => {
        const out = getInvoiceOutstandingMinor(i.id);
        const m = demoState.members.find((mem) => mem.id === i.memberId);
        return {
          id: i.id,
          number: i.number,
          memberId: i.memberId,
          memberName: m ? `${m.firstName} ${m.lastName}`.trim() : i.memberId,
          memberCode: m?.memberCode ?? "",
          outstandingMinor: out,
          currency: i.currency,
          dueDate: i.dueDate,
        };
      })
      .filter((i) => i.outstandingMinor > 0);
  }, [demo, demoState.invoices, demoState.members, getInvoiceOutstandingMinor]);

  // Three independent queues: one that fails says so and leaves the others usable.
  const unpaid = useApiRead(
    "issues/unpaid",
    (api) => listInvoices(api, { status: "outstanding", limit: queueSize }),
    "Could not load unpaid balances.",
  );
  const failedSyncs = useApiPages(
    isManagement ? "issues/biometric-failed" : null,
    (api, cursor) => listBiometricMappings(api, { status: "failed", limit: queueSize, cursor }),
    "Could not load biometric sync failures.",
  );
  const deletions = useApiPages(
    isOwner ? "issues/deletion-requests" : null,
    (api, cursor) => listDeletionRequests(api, { limit: queueSize, cursor }),
    "Could not load deletion requests.",
  );

  const serverUnpaid = unpaid.data?.items.filter((i) => i.outstandingMinor > 0) ?? null;
  const openCount = demo ? demoOverdueInvoices.length : serverUnpaid?.length;

  const resyncMapping = async (mappingId: string) => {
    setBusyId(mappingId);
    setError(null);
    setFeedback(null);
    try {
      await resyncBiometricMapping(apiFetch, mappingId);
      setFeedback("Biometric device sync retried.");
      void failedSyncs.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Re-sync failed.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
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

      {/* Queue 1: Payment & Balance Issues */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div>
              <CardTitle>Unpaid balances & fee issues</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Resolve open dues with immediate fee collection or inspect member ledger notes.
              </p>
            </div>
          </div>
          {openCount === undefined ? null : (
            <StatusBadge tone="neutral" label={`${openCount}${unpaid.data?.nextCursor ? "+" : ""} open`} />
          )}
        </div>

        {demo ? (
          <UnpaidList
            invoices={demoOverdueInvoices}
            onCollectForMember={onCollectForMember}
            onOpenAccount={onOpenAccount}
          />
        ) : (
          <ReadSection read={unpaid} label="unpaid balances">
            {() => (
              <UnpaidList
                invoices={(serverUnpaid ?? []).map((i) => ({
                  ...i,
                  memberName: i.memberName ?? "",
                  memberCode: i.memberCode ?? "",
                }))}
                onCollectForMember={onCollectForMember}
                onOpenAccount={onOpenAccount}
              />
            )}
          </ReadSection>
        )}
      </Card>

      {/* Queue 2: Biometric / Door Access Sync Failures */}
      {isManagement ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div>
                <CardTitle>Biometric door access issues</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Members with failed terminal synchronization needing retry or credential inspection.
                </p>
              </div>
            </div>
            <Link
              href="/attendance/devices"
              className="text-xs font-medium text-[var(--color-accent-text)] hover:underline"
            >
              Biometric devices
            </Link>
          </div>

          <ReadSection read={failedSyncs} label="biometric sync failures">
            {({ items }) =>
              items.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No failed biometric terminal syncs.</p>
              ) : (
                <div className="divide-y divide-[var(--color-border)] text-sm">
                  {items.map((mp) => (
                    <div key={mp.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div>
                        <button
                          type="button"
                          onClick={() => onOpenAccount(mp.memberId)}
                          className="font-semibold text-[var(--color-text-primary)] hover:underline"
                        >
                          {mp.memberName} ({mp.memberCode})
                        </button>
                        <p className="text-xs text-[var(--color-danger-text)]">
                          Device {mp.deviceSerial} · {mp.lastError ?? "Sync failed"}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busyId === mp.id}
                        onClick={() => void resyncMapping(mp.id)}
                      >
                        {busyId === mp.id ? "Syncing..." : "Re-sync"}
                      </Button>
                    </div>
                  ))}
                  <LoadMore read={failedSyncs} label="Load more sync failures" />
                </div>
              )
            }
          </ReadSection>
        </Card>
      ) : null}

      {/* Queue 3: Owner Privacy / Erasure Requests */}
      {isOwner ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div>
                <CardTitle>Privacy & deletion requests</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Pending member erasure requests requiring Owner review on the member profile.
                </p>
              </div>
            </div>
            <Link href="/retention" className="text-xs font-medium text-[var(--color-accent-text)] hover:underline">
              Retention policy
            </Link>
          </div>

          <ReadSection read={deletions} label="deletion requests">
            {(page) => {
              const pending = page.items.filter((r) => r.status === "pending");
              return pending.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">
                  {deletions.hasMore
                    ? "None pending among the requests loaded so far."
                    : "No pending member deletion requests."}
                </p>
              ) : (
                <div className="divide-y divide-[var(--color-border)] text-sm">
                  {pending.map((req) => (
                    <div key={req.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div>
                        <p className="font-medium text-[var(--color-text-primary)]">{req.reason}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          Member ID: {req.memberId} · Requested {formatDate(req.createdAt)}
                        </p>
                      </div>
                      <Button asChild size="sm" variant="secondary">
                        <Link href={`/members/view?id=${req.memberId}`}>Review & action</Link>
                      </Button>
                    </div>
                  ))}
                </div>
              );
            }}
          </ReadSection>
          <LoadMore read={deletions} label="Load older requests" />
        </Card>
      ) : null}
    </div>
  );
}

function UnpaidList({
  invoices,
  onCollectForMember,
  onOpenAccount,
}: {
  invoices: OverdueInvoice[];
  onCollectForMember: (memberId: string) => void;
  onOpenAccount: (memberId: string) => void;
}) {
  return invoices.length === 0 ? (
    <p className="flex items-center gap-1.5 text-sm text-[var(--color-success-text)]">
      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
      All issued member invoices are settled.
    </p>
  ) : (
    <div className="divide-y divide-[var(--color-border)] text-sm">
      {invoices.map((inv) => (
        <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div>
            <button
              type="button"
              onClick={() => onOpenAccount(inv.memberId)}
              className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
            >
              {inv.memberName} ({inv.memberCode})
            </button>
            <p className="text-xs text-[var(--color-text-secondary)]">
              {inv.memberCode} · Invoice {inv.number} · Due {formatDate(inv.dueDate)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums font-semibold text-[var(--color-danger-text)]">
              {formatMoneyMinor(inv.outstandingMinor, inv.currency)}
            </span>
            <Button type="button" size="sm" variant="secondary" onClick={() => onCollectForMember(inv.memberId)}>
              Collect fee
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
