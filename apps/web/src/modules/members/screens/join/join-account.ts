"use client";

import { useEffect, useMemo, useState } from "react";
import { listInvoices, listPayments } from "@/modules/billing";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { getMemberHistory } from "../../api/members";

export interface AccountMembership {
  id: string;
  planName: string;
  startDate: string;
  endDate: string;
  status: string;
}

export interface AccountInvoice {
  id: string;
  number: string;
  issueDate: string;
  dueDate: string;
  status: string;
  totalMinor: number;
  outstandingMinor: number;
  currency: string;
}

export interface AccountPayment {
  id: string;
  amountMinor: number;
  currency: string;
  method: string;
  receivedAt: string;
}

export interface MemberAccount {
  memberships: AccountMembership[];
  invoices: AccountInvoice[];
  payments: AccountPayment[];
}

/** The member's memberships, invoices and payments (newest first) for the last join steps. */
export function useMemberAccount(memberId: string): {
  account: MemberAccount | null;
  error: string | null;
} {
  const demo = isDemoMode();
  const { authenticated, apiFetch, branchId } = useSession();
  const { state, getInvoiceOutstandingMinor } = useDemoStore();
  const [server, setServer] = useState<{
    memberId: string;
    account: MemberAccount | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (demo || !authenticated || !memberId) return;
    let active = true;
    Promise.all([
      getMemberHistory(apiFetch, memberId),
      listInvoices(apiFetch, { memberId, limit: 20 }),
      listPayments(apiFetch, { memberId, limit: 20 }),
    ])
      .then(([history, invoices, payments]) => {
        if (!active) return;
        setServer({
          memberId,
          error: null,
          account: {
            memberships: history.memberships.map((m) => ({
              id: m.id,
              planName: m.planName,
              startDate: m.startDate,
              endDate: m.endDate,
              status: m.status,
            })),
            invoices: invoices.items.map((i) => ({
              id: i.id,
              number: i.number,
              issueDate: i.issueDate,
              dueDate: i.dueDate,
              status: i.status,
              totalMinor: i.totalMinor,
              outstandingMinor: i.outstandingMinor,
              currency: i.currency,
            })),
            payments: payments.items.map((p) => ({
              id: p.id,
              amountMinor: p.amountMinor,
              currency: p.currency,
              method: p.method,
              receivedAt: p.receivedAt,
            })),
          },
        });
      })
      .catch((err: unknown) => {
        if (active)
          setServer({
            memberId,
            account: null,
            error: err instanceof ApiProblemError ? err.message : "Could not load the member's account.",
          });
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, memberId]);

  const demoAccount = useMemo<MemberAccount | null>(() => {
    if (!demo || !memberId) return null;
    const planName = (versionId: string) =>
      state.plans.find((p) => p.versions.some((v) => v.id === versionId))?.name ?? "Membership plan";
    return {
      memberships: state.memberships
        .filter((m) => m.memberId === memberId)
        .sort((a, b) => b.startDate.localeCompare(a.startDate))
        .map((m) => ({
          id: m.id,
          planName: planName(m.planVersionId),
          startDate: m.startDate,
          endDate: m.endDate,
          status: m.status,
        })),
      invoices: state.invoices
        .filter((i) => i.memberId === memberId)
        .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.number.localeCompare(a.number))
        .map((i) => ({
          id: i.id,
          number: i.number,
          issueDate: i.issueDate,
          dueDate: i.dueDate,
          status: i.status,
          totalMinor: i.totalMinor,
          outstandingMinor: i.status === "void" ? 0 : getInvoiceOutstandingMinor(i.id),
          currency: i.currency,
        })),
      payments: state.payments
        .filter((p) => p.memberId === memberId)
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
        .map((p) => ({
          id: p.id,
          amountMinor: p.amountMinor,
          currency: p.currency,
          method: p.method,
          receivedAt: p.receivedAt,
        })),
    };
  }, [demo, getInvoiceOutstandingMinor, memberId, state.invoices, state.memberships, state.payments, state.plans]);

  if (!memberId) return { account: null, error: null };
  if (demo) return { account: demoAccount, error: null };
  const current = server?.memberId === memberId ? server : null;
  return { account: current?.account ?? null, error: current?.error ?? null };
}
