"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Fingerprint, ShieldAlert } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { listInvoices } from "@/modules/billing";
import { listBiometricMappings, resyncBiometricMapping } from "@/modules/biometrics";
import { listDeletionRequests } from "../../api/members";

/* -------------------------------------------------------------------------- */
/* 5. HANDLE MEMBER ISSUES                                                    */
/* -------------------------------------------------------------------------- */

interface BioFailedMapping {
  id: string;
  memberId: string;
  memberCode: string;
  memberName: string;
  deviceSerial: string;
  syncStatus: string;
  lastError: string | null;
}

interface DeletionRequestRow {
  id: string;
  memberId: string;
  status: string;
  reason: string | null;
  createdAt: string;
}

export function MemberIssuesPanel({
  onCollectForMember,
  onOpenAccount,
}: {
  onCollectForMember: (memberId: string) => void;
  onOpenAccount: (memberId: string) => void;
}) {
  const demo = isDemoMode();
  const { user, authenticated, branchId, apiFetch } = useSession();
  const { state: demoState, getInvoiceOutstandingMinor } = useDemoStore();

  const [serverOverdueInvoices, setServerOverdueInvoices] = useState<
    {
      id: string;
      number: string;
      memberId: string;
      memberName: string;
      memberCode: string;
      outstandingMinor: number;
      currency: string;
      dueDate: string;
    }[]
  >([]);
  const [failedBio, setFailedBio] = useState<BioFailedMapping[]>([]);
  const [deletionRequests, setDeletionRequests] = useState<DeletionRequestRow[]>([]);
  const [issuesTick, setIssuesTick] = useState(0);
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

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void Promise.all([
      listInvoices(apiFetch, { status: "outstanding", limit: 20 }),
      isManagement
        ? listBiometricMappings(apiFetch).catch(() => [] as BioFailedMapping[])
        : Promise.resolve([] as BioFailedMapping[]),
      isOwner
        ? listDeletionRequests(apiFetch, 20).catch(() => [] as DeletionRequestRow[])
        : Promise.resolve([] as DeletionRequestRow[]),
    ])
      .then(([invoicePage, mappings, deletionRequests]) => {
        if (!active) return;
        setServerOverdueInvoices(
          invoicePage.items
            .filter((i) => i.outstandingMinor > 0)
            .map((i) => ({ ...i, memberName: i.memberName ?? "", memberCode: i.memberCode ?? "" })),
        );
        setFailedBio(mappings.filter((mp) => mp.syncStatus === "failed"));
        setDeletionRequests(deletionRequests.filter((r) => r.status === "pending"));
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load issue queues.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, isManagement, isOwner, issuesTick]);

  const overdueInvoices = demo ? demoOverdueInvoices : serverOverdueInvoices;

  const resyncMapping = async (mappingId: string) => {
    setBusyId(mappingId);
    setError(null);
    setFeedback(null);
    try {
      await resyncBiometricMapping(apiFetch, mappingId);
      setFeedback("Biometric device sync retried.");
      setIssuesTick((t) => t + 1);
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
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs font-medium text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-2.5 text-xs font-medium text-[var(--color-success-text)]"
        >
          {feedback}
        </p>
      ) : null}

      {/* Queue 1: Payment & Balance Issues */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-warning)]/20 text-[var(--color-warning-text)]">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <CardTitle className="text-base">Unpaid balances & fee issues</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Resolve open dues with immediate fee collection or inspect member ledger notes.
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[var(--color-accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--color-accent-text)] tabular-nums">
            {overdueInvoices.length} open
          </span>
        </div>

        {overdueInvoices.length === 0 ? (
          <p className="flex items-center gap-1.5 text-sm text-[var(--color-success-text)]">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            All issued member invoices are settled.
          </p>
        ) : (
          <div className="divide-y divide-[var(--color-border)] text-sm">
            {overdueInvoices.map((inv) => (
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
                  <Button type="button" size="sm" onClick={() => onCollectForMember(inv.memberId)}>
                    Collect fee
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Queue 2: Biometric / Door Access Sync Failures */}
      {isManagement ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                <Fingerprint className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <CardTitle className="text-base">Biometric door access issues</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Members with failed terminal synchronization needing retry or credential inspection.
                </p>
              </div>
            </div>
            <Link
              href="/settings/integrations"
              className="text-xs font-medium text-[var(--color-accent-text)] hover:underline"
            >
              Biometric console →
            </Link>
          </div>

          {failedBio.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">No failed biometric terminal syncs.</p>
          ) : (
            <div className="divide-y divide-[var(--color-border)] text-sm">
              {failedBio.map((mp) => (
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
            </div>
          )}
        </Card>
      ) : null}

      {/* Queue 3: Owner Privacy / Erasure Requests */}
      {isOwner ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <CardTitle className="text-base">Privacy & deletion requests</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Pending member erasure requests requiring Owner review on the member profile.
                </p>
              </div>
            </div>
            <Link href="/retention" className="text-xs font-medium text-[var(--color-accent-text)] hover:underline">
              Retention policy →
            </Link>
          </div>

          {deletionRequests.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">No pending member deletion requests.</p>
          ) : (
            <div className="divide-y divide-[var(--color-border)] text-sm">
              {deletionRequests.map((req) => (
                <div key={req.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <p className="font-medium text-[var(--color-text-primary)]">{req.reason}</p>
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      Member ID: {req.memberId} · Requested {req.createdAt.slice(0, 10)}
                    </p>
                  </div>
                  <Button asChild size="sm" variant="secondary">
                    <Link href={`/members/view?id=${req.memberId}`}>Review & action →</Link>
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}
