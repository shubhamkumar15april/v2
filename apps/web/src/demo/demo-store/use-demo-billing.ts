import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { DemoActionResult } from "./context";
import type { DemoReads } from "./use-demo-reads";
import type { DemoPayment, DemoState } from "../types";

/** Payments, refunds and voided invoices. */
export function useDemoBilling(
  state: DemoState,
  setState: Dispatch<SetStateAction<DemoState>>,
  {
    getInvoiceAllocatedMinor,
    getInvoiceOutstandingMinor,
    getPaymentRefundedMinor,
    getPaymentUnallocatedMinor,
  }: DemoReads,
) {
  const recordPayment = useCallback(
    (input: {
      memberId: string;
      amountMinor: number;
      method: DemoPayment["method"];
      externalReference: string | null;
    }): DemoActionResult<DemoPayment> => {
      if (input.amountMinor <= 0) {
        return { ok: false, error: "Payment amount must be greater than zero." };
      }
      const payment: DemoPayment = {
        id: `pay_${Date.now()}`,
        memberId: input.memberId,
        amountMinor: input.amountMinor,
        currency: state.branch.currency,
        method: input.method,
        receivedAt: new Date().toISOString(),
        externalReference: input.externalReference?.trim() || null,
      };

      let remaining = input.amountMinor;
      const openInvoices = state.invoices
        .filter((i) => i.memberId === input.memberId && i.status !== "void" && getInvoiceOutstandingMinor(i.id) > 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

      const newAllocations = openInvoices.flatMap((inv) => {
        if (remaining <= 0) return [];
        const due = getInvoiceOutstandingMinor(inv.id);
        const alloc = Math.min(remaining, due);
        remaining -= alloc;
        return [
          {
            id: `al_${Date.now()}_${inv.id}`,
            paymentId: payment.id,
            invoiceId: inv.id,
            amountMinor: alloc,
            refundId: null,
            reason: null,
            createdAt: new Date().toISOString(),
          },
        ];
      });

      setState((prev) => {
        const allAllocations = [...prev.allocations, ...newAllocations];
        return {
          ...prev,
          payments: [payment, ...prev.payments],
          allocations: allAllocations,
          invoices: prev.invoices.map((inv) => {
            if (inv.status === "void") return inv;
            const net = allAllocations.filter((a) => a.invoiceId === inv.id).reduce((sum, a) => sum + a.amountMinor, 0);
            const nextStatus = net <= 0 ? "open" : net >= inv.totalMinor ? "paid" : "partially_paid";
            return { ...inv, status: nextStatus };
          }),
        };
      });

      return { ok: true, data: payment };
    },
    [state.branch.currency, state.invoices, getInvoiceOutstandingMinor, setState],
  );

  const refundPayment = useCallback(
    (input: {
      paymentId: string;
      amountMinor: number;
      reason: string;
      deallocations: { invoiceId: string; amountMinor: number }[];
    }): DemoActionResult<void> => {
      const payment = state.payments.find((p) => p.id === input.paymentId);
      if (!payment) return { ok: false, error: "Payment not found." };
      if (!input.reason.trim()) return { ok: false, error: "Refund reason is required." };

      const refunded = getPaymentRefundedMinor(payment.id);
      const refundable = payment.amountMinor - refunded;
      if (input.amountMinor <= 0 || input.amountMinor > refundable) {
        return { ok: false, error: "Refund exceeds remaining refundable balance." };
      }

      const unallocated = getPaymentUnallocatedMinor(payment.id);
      const requiredDealloc = Math.max(0, input.amountMinor - unallocated);
      const providedDealloc = input.deallocations.reduce((s, d) => s + d.amountMinor, 0);
      if (providedDealloc !== requiredDealloc) {
        return {
          ok: false,
          error: `Deallocation total must equal exactly ${requiredDealloc} minor units.`,
        };
      }

      const refundId = `ref_${Date.now()}`;
      const negativeAllocs = input.deallocations
        .filter((d) => d.amountMinor > 0)
        .map((d) => ({
          id: `al_${Date.now()}_${d.invoiceId}`,
          paymentId: payment.id,
          invoiceId: d.invoiceId,
          amountMinor: -d.amountMinor,
          refundId,
          reason: input.reason.trim(),
          createdAt: new Date().toISOString(),
        }));

      setState((prev) => {
        const allAllocations = [...prev.allocations, ...negativeAllocs];
        return {
          ...prev,
          refunds: [
            ...prev.refunds,
            {
              id: refundId,
              paymentId: payment.id,
              amountMinor: input.amountMinor,
              reason: input.reason.trim(),
              createdAt: new Date().toISOString(),
            },
          ],
          allocations: allAllocations,
          invoices: prev.invoices.map((inv) => {
            if (inv.status === "void") return inv;
            const net = allAllocations.filter((a) => a.invoiceId === inv.id).reduce((sum, a) => sum + a.amountMinor, 0);
            const nextStatus = net <= 0 ? "open" : net >= inv.totalMinor ? "paid" : "partially_paid";
            return { ...inv, status: nextStatus };
          }),
        };
      });

      return { ok: true };
    },
    [state.payments, getPaymentRefundedMinor, getPaymentUnallocatedMinor, setState],
  );

  const voidInvoice = useCallback(
    (invoiceId: string, reason: string): DemoActionResult<void> => {
      if (!reason.trim()) return { ok: false, error: "Void reason is required." };
      if (getInvoiceAllocatedMinor(invoiceId) !== 0) {
        return { ok: false, error: "Cannot void an invoice with positive net allocations." };
      }
      setState((prev) => ({
        ...prev,
        invoices: prev.invoices.map((inv) =>
          inv.id === invoiceId ? { ...inv, status: "void", voidReason: reason.trim() } : inv,
        ),
      }));
      return { ok: true };
    },
    [getInvoiceAllocatedMinor, setState],
  );

  return { recordPayment, refundPayment, voidInvoice };
}
