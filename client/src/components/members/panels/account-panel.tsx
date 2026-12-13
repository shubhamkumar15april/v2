"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Receipt } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  PaidInvoiceReceiptCard,
  PAYMENT_METHOD_LABELS,
  type GeneratedInvoiceDocument,
} from "@/components/billing/paid-invoice-receipt-card";
import { MemberCombobox } from "@/components/members/member-combobox";
import { MemberStatusBadge } from "@/components/members/member-status-badge";
import { useDemoStore } from "@/demo/demo-store";
import type { DerivedMemberStatus } from "@/demo/types";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { formatMoneyMinor } from "@/lib/format";
import type { MemberOpenInvoice } from "./types";

/* -------------------------------------------------------------------------- */
/* 4. VIEW MEMBER ACCOUNT 360                                                 */
/* -------------------------------------------------------------------------- */

interface ServerAccountPayment {
  id: string;
  amountMinor: number;
  netAllocatedMinor: number;
  unallocatedMinor: number;
  currency: string;
  method: string;
  receivedAt: string;
  externalReference: string | null;
}

interface ServerAccountDetail {
  id: string;
  memberCode: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  status: string;
  accessStatus: DerivedMemberStatus;
  outstandingMinor: number;
  unallocatedMinor: number;
  currency: string;
  memberships: { id: string; status: string; startDate: string; endDate: string; planName?: string }[];
  trainerHistory: { id: string; trainerId: string; trainerName?: string | null; assignedFrom: string; assignedTo: string | null }[];
  recentAttendance: { id: string; gymDay: string; source: string }[];
}

export function MemberAccountPanel({
  initialMemberId = "",
  onCollectForMember,
}: {
  initialMemberId?: string;
  onCollectForMember: (memberId: string) => void;
}) {
  const demo = isDemoMode();
  const { authenticated, branchId, branchName, apiFetch } = useSession();
  const {
    state: demoState,
    getDerivedMemberStatus,
    getMemberOutstandingMinor,
    getMemberUnallocatedMinor,
    getCurrentTrainerForMember,
    getPaymentAllocatedMinor,
    getPaymentUnallocatedMinor,
  } = useDemoStore();

  const [selectedId, setSelectedId] = useState(initialMemberId);
  const [prevInitialMemberId, setPrevInitialMemberId] = useState(initialMemberId);
  if (prevInitialMemberId !== initialMemberId) {
    setPrevInitialMemberId(initialMemberId);
    if (initialMemberId) setSelectedId(initialMemberId);
  }
  const [serverDetail, setServerDetail] = useState<ServerAccountDetail | null>(null);
  const [serverInvoices, setServerInvoices] = useState<MemberOpenInvoice[]>([]);
  const [serverPayments, setServerPayments] = useState<ServerAccountPayment[]>([]);
  const [selectedReceipt, setSelectedReceipt] = useState<GeneratedInvoiceDocument | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated || !selectedId) return;
    let active = true;
    Promise.all([
      apiFetch<ServerAccountDetail>(`/api/v1/members/${encodeURIComponent(selectedId)}`),
      apiFetch<{ items: MemberOpenInvoice[] }>(`/api/v1/invoices?memberId=${encodeURIComponent(selectedId)}&limit=10`),
      apiFetch<{ items: ServerAccountPayment[] }>(`/api/v1/payments?memberId=${encodeURIComponent(selectedId)}&limit=10`),
    ])
      .then(([mem, inv, pay]) => {
        if (!active) return;
        setServerDetail(mem.data);
        setServerInvoices(inv.data.items);
        setServerPayments(pay.data.items);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load account.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, selectedId]);

  const demoAccount = useMemo(() => {
    if (!demo || !selectedId) return null;
    const m = demoState.members.find((mem) => mem.id === selectedId);
    if (!m) return null;
    return {
      id: m.id,
      memberCode: m.memberCode,
      firstName: m.firstName,
      lastName: m.lastName,
      phone: m.phone,
      email: m.email,
      notes: m.notes,
      status: m.status,
      accessStatus: getDerivedMemberStatus(m.id),
      outstandingMinor: getMemberOutstandingMinor(m.id),
      unallocatedMinor: getMemberUnallocatedMinor(m.id),
      currency: demoState.branch.currency,
      memberships: demoState.memberships.filter((ms) => ms.memberId === m.id),
      trainerName: getCurrentTrainerForMember(m.id)?.name ?? "Unassigned",
      recentAttendance: demoState.attendance.filter((c) => c.memberId === m.id).slice(0, 8),
      invoices: demoState.invoices.filter((i) => i.memberId === m.id),
      payments: demoState.payments.filter((p) => p.memberId === m.id),
    };
  }, [demo, demoState.attendance, demoState.branch.currency, demoState.invoices, demoState.members, demoState.memberships, demoState.payments, getCurrentTrainerForMember, getDerivedMemberStatus, getMemberOutstandingMinor, getMemberUnallocatedMinor, selectedId]);

  const detail = demo ? demoAccount : serverDetail;

  return (
    <div className="space-y-5">
      <Card className="no-print space-y-3">
        <CardTitle>View Member Account (360° Ledger & Activity)</CardTitle>
        <MemberCombobox
          id="hub-account-member"
          label="Select member"
          value={selectedId}
          onChange={(id) => {
            setSelectedId(id);
            setSelectedReceipt(null);
          }}
        />
      </Card>

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-xs font-medium text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}

      {selectedReceipt ? (
        <PaidInvoiceReceiptCard doc={selectedReceipt} onDismiss={() => setSelectedReceipt(null)} />
      ) : null}

      {detail ? (
        <div className="space-y-5">
          <Card className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-bold text-[var(--color-text-primary)]">
                    {detail.firstName} {detail.lastName}
                  </h3>
                  <MemberStatusBadge status={detail.accessStatus} />
                </div>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {detail.memberCode} · {detail.phone ?? "No phone"} · {detail.email ?? "No email"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => onCollectForMember(detail.id)}
                >
                  Enroll / Collect fee
                </Button>
                <Button asChild size="sm" variant="secondary">
                  <Link href={`/members/${detail.id}`}>Full profile & edit →</Link>
                </Button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Outstanding dues</p>
                <p className="mt-1 tabular-nums text-base font-bold text-[var(--color-danger-text)]">
                  {formatMoneyMinor(detail.outstandingMinor, detail.currency)}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Unallocated credit</p>
                <p className="mt-1 tabular-nums text-base font-bold text-[var(--color-success-text)]">
                  {formatMoneyMinor(detail.unallocatedMinor, detail.currency)}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Memberships</p>
                <p className="mt-1 text-base font-bold text-[var(--color-text-primary)]">
                  {detail.memberships.length}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3">
                <p className="text-[11px] text-[var(--color-text-secondary)]">Assigned trainer</p>
                <p className="mt-1 truncate text-sm font-semibold text-[var(--color-text-primary)]">
                  {"trainerName" in detail
                    ? detail.trainerName
                    : detail.trainerHistory.find((t) => !t.assignedTo)?.trainerName ?? "Unassigned"}
                </p>
              </div>
            </div>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="space-y-3">
              <CardTitle className="text-base">Recent Invoices</CardTitle>
              {(demo ? demoAccount?.invoices ?? [] : serverInvoices).length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No invoices issued yet.</p>
              ) : (
                <div className="divide-y divide-[var(--color-border)] text-sm">
                  {(demo
                    ? (demoAccount?.invoices ?? []).map((i) => ({
                        id: i.id,
                        number: i.number,
                        dueDate: i.dueDate,
                        status: i.status,
                        totalMinor: i.totalMinor,
                        currency: i.currency,
                      }))
                    : serverInvoices
                  ).map((inv) => (
                    <div key={inv.id} className="flex items-center justify-between gap-2 py-2">
                      <div>
                        <Link
                          href={`/billing/invoices/${inv.id}`}
                          className="font-semibold text-[var(--color-accent-text)] hover:underline"
                        >
                          {inv.number}
                        </Link>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          Due {inv.dueDate} · {inv.status}
                        </p>
                      </div>
                      <span className="tabular-nums font-medium">
                        {formatMoneyMinor(inv.totalMinor, inv.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="space-y-3">
              <CardTitle className="text-base">Payments & Printable Receipts</CardTitle>
              {(demo ? demoAccount?.payments ?? [] : serverPayments).length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No payments recorded yet.</p>
              ) : (
                <div className="divide-y divide-[var(--color-border)] text-sm">
                  {(demo ? demoAccount?.payments ?? [] : serverPayments).map((pay) => {
                    const allocMinor = demo
                      ? getPaymentAllocatedMinor(pay.id)
                      : (pay as ServerAccountPayment).netAllocatedMinor;
                    const unallocMinor = demo
                      ? getPaymentUnallocatedMinor(pay.id)
                      : (pay as ServerAccountPayment).unallocatedMinor;
                    return (
                      <div key={pay.id} className="flex items-center justify-between gap-2 py-2">
                        <div>
                          <p className="font-semibold tabular-nums">
                            {formatMoneyMinor(pay.amountMinor, pay.currency)}{" "}
                            <span className="text-xs font-normal text-[var(--color-text-secondary)]">
                              ({PAYMENT_METHOD_LABELS[pay.method] ?? pay.method})
                            </span>
                          </p>
                          <p className="text-xs text-[var(--color-text-secondary)]">
                            {pay.receivedAt.slice(0, 10)}
                            {pay.externalReference ? ` · Ref: ${pay.externalReference}` : ""}
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setSelectedReceipt({
                              receiptNumber: `RCPT-${pay.id.slice(-6).toUpperCase()}`,
                              paymentId: pay.id,
                              branchName: demo ? demoState.branch.name : branchName || "Forge Branch",
                              memberId: detail.id,
                              memberName: `${detail.firstName} ${detail.lastName}`.trim(),
                              memberCode: detail.memberCode,
                              amountPaidMinor: pay.amountMinor,
                              netAllocatedMinor: allocMinor,
                              unallocatedMinor: unallocMinor,
                              currency: pay.currency,
                              method: pay.method,
                              reference: pay.externalReference,
                              issuedAt: pay.receivedAt,
                              invoiceStatus: unallocMinor === 0 && allocMinor > 0 ? "paid" : "partially_paid",
                            })
                          }
                        >
                          <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Receipt</span>
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        </div>
      ) : (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Search and choose a member above to inspect memberships, outstanding dues, receipts, and attendance.
          </p>
        </Card>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
