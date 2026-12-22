"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CreditCard, UserPlus } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import {
  getInvoice,
  listInvoices,
  PaidInvoiceReceiptCard,
  recordPayment as recordServerPayment,
  type GeneratedInvoiceDocument,
  type GeneratedInvoiceLine,
} from "@/modules/billing";
import { enrollMember as enrollServerMember } from "@/modules/memberships";
import { getMember } from "../../api/members";
import { MemberCombobox } from "../member-combobox";
import { useDemoStore } from "@/demo/demo-store";
import type { DemoPayment } from "@/demo/types";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { getBranchOverview } from "@/shared/api/branch-overview";
import { addDaysIso, formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { listPlans, listTrainers, type Trainer } from "@/modules/catalog";
import type { MemberOpenInvoice, ServerPlan } from "./types";
import { RequiredMark } from "@/shared/ui/required-mark";

/* -------------------------------------------------------------------------- */
/* ENROLL AN EXISTING MEMBER, COLLECT THE FEE, PRINT THE INVOICE AND RECEIPT   */
/* -------------------------------------------------------------------------- */

/**
 * One form: pick an existing member, a plan and (optionally) take the payment in the same submit. Members are
 * created only on Add member, never here, so a member is never entered twice.
 */

/** The invoice a payment should settle: the enrollment's new invoice, or the member's oldest open one. */
interface PaymentTarget {
  invoiceId: string | null;
  invoiceNumber: string | null;
  outstandingMinor: number;
  totalMinor: number;
}

interface EnrolledSummary {
  memberId: string;
  memberName: string;
  memberCode: string;
  planLabel: string;
  startDate: string;
  endDate: string;
  invoiceId: string;
  invoiceNumber: string;
  totalMinor: number;
  currency: string;
}

const inputClass =
  "min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm";
const labelClass = "mb-1 block text-xs font-medium";

function toMajor(minor: number): string {
  return (minor / 100).toFixed(2).replace(/\.00$/, "");
}

function PaymentFields({
  idPrefix,
  currency,
  amount,
  onAmount,
  method,
  onMethod,
  reference,
  onReference,
}: {
  idPrefix: string;
  currency: string;
  amount: string;
  onAmount: (value: string) => void;
  method: DemoPayment["method"];
  onMethod: (value: DemoPayment["method"]) => void;
  reference: string;
  onReference: (value: string) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div>
        <label htmlFor={`${idPrefix}-amount`} className={labelClass}>
          Amount received ({currency})
          <RequiredMark />
        </label>
        <input
          id={`${idPrefix}-amount`}
          type="number"
          step="0.01"
          min="0.01"
          required
          value={amount}
          onChange={(e) => onAmount(e.target.value)}
          className={`${inputClass} tabular-nums`}
        />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-method`} className={labelClass}>
          Payment method
        </label>
        <select
          id={`${idPrefix}-method`}
          value={method}
          onChange={(e) => onMethod(e.target.value as DemoPayment["method"])}
          className={inputClass}
        >
          <option value="upi_manual">UPI</option>
          <option value="cash">Cash</option>
          <option value="card_manual">Card (POS)</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="other">Other</option>
        </select>
      </div>
      <div>
        <label htmlFor={`${idPrefix}-ref`} className={labelClass}>
          Reference (UTR / slip)
        </label>
        <input
          id={`${idPrefix}-ref`}
          value={reference}
          onChange={(e) => onReference(e.target.value)}
          className={inputClass}
        />
      </div>
    </div>
  );
}

export function MemberEnrollReceiptPanel({
  initialMemberId = "",
  initialStep,
  onOpenAccount,
  onAddMember,
  onBack,
}: {
  initialMemberId?: string;
  initialStep?: "enroll" | "pay_now";
  onOpenAccount: (memberId: string) => void;
  /** Opens Add member. Without it the panel links to /members/new. */
  onAddMember?: () => void;
  onBack?: () => void;
}) {
  const demo = isDemoMode();
  const { authenticated, branchId, branchName, apiFetch, user } = useSession();
  const {
    state: demoState,
    enrollMember,
    recordPayment,
    getMemberOutstandingMinor,
    getInvoiceOutstandingMinor,
  } = useDemoStore();
  const role = demo ? demoState.activeRole : (user?.role ?? null);
  // WF-22: only Owner and Manager may discount; the server enforces it too.
  const canDiscount = role === "owner" || role === "manager";

  const [step, setStep] = useState<"enroll" | "pay_now" | "invoice">(initialStep ?? "enroll");
  const [selectedMemberId, setSelectedMemberId] = useState(initialMemberId);
  const [prevInitialMemberId, setPrevInitialMemberId] = useState(initialMemberId);
  if (prevInitialMemberId !== initialMemberId) {
    setPrevInitialMemberId(initialMemberId);
    if (initialMemberId) {
      setSelectedMemberId(initialMemberId);
      setStep(initialStep ?? "enroll");
    }
  }
  const [selectedMemberMeta, setSelectedMemberMeta] = useState<{ displayName: string; memberCode: string } | null>(
    null,
  );

  const [serverPlans, setServerPlans] = useState<ServerPlan[]>([]);
  const [serverTrainers, setServerTrainers] = useState<Trainer[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(demo);
  const [currency, setCurrency] = useState("INR");
  const [gymDay, setGymDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [planVersionId, setPlanVersionId] = useState("");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [trainerId, setTrainerId] = useState("");
  const [discountMajor, setDiscountMajor] = useState("");
  const [discountReason, setDiscountReason] = useState("");

  const [collectNow, setCollectNow] = useState(true);
  /** null = follow the payable total; a string once the desk types its own amount (part payment). */
  const [amountOverride, setAmountOverride] = useState<string | null>(null);
  const [method, setMethod] = useState<DemoPayment["method"]>("upi_manual");
  const [externalReference, setExternalReference] = useState("");

  const [enrolled, setEnrolled] = useState<EnrolledSummary | null>(null);
  const [serverOpenInvoices, setServerOpenInvoices] = useState<MemberOpenInvoice[]>([]);
  const [dueAmount, setDueAmount] = useState("");
  const [generatedDoc, setGeneratedDoc] = useState<GeneratedInvoiceDocument | null>(null);
  const [ledgerTick, setLedgerTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    Promise.all([listPlans(apiFetch), listTrainers(apiFetch), getBranchOverview(apiFetch)])
      .then(([pl, tr, ov]) => {
        if (!active) return;
        const activePlans = pl.filter((p) => p.active && p.versions.length > 0);
        setServerPlans(activePlans);
        setServerTrainers(tr.filter((t) => t.status === "active"));
        setCurrency(ov.currency || "INR");
        setGymDay(ov.gymDay);
        setStartDate(ov.gymDay);
        setCatalogLoaded(true);
        const latest = activePlans[0]?.versions.at(-1);
        if (latest) setPlanVersionId((prev) => prev || latest.id);
      })
      .catch(() => {
        if (active) setCatalogLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo]);

  const demoPlans = useMemo(() => demoState.plans.filter((p) => p.active), [demoState.plans]);
  const effectivePlanVersionId = demo ? planVersionId || demoPlans[0]?.currentVersionId || "" : planVersionId;
  const effectiveStartDate = demo ? startDate || demoState.todayGymDay : startDate;

  const demoOpenInvoices = useMemo<MemberOpenInvoice[]>(() => {
    if (!demo || !selectedMemberId) return [];
    return demoState.invoices
      .filter((i) => i.memberId === selectedMemberId && i.status !== "void")
      .map((i) => ({
        id: i.id,
        number: i.number,
        dueDate: i.dueDate,
        status: i.status,
        totalMinor: i.totalMinor,
        outstandingMinor: getInvoiceOutstandingMinor(i.id),
        currency: i.currency,
      }))
      .filter((i) => i.outstandingMinor > 0);
  }, [demo, demoState.invoices, getInvoiceOutstandingMinor, selectedMemberId]);

  const demoMemberMeta = useMemo(() => {
    if (!demo || !selectedMemberId) return null;
    const dm = demoState.members.find((m) => m.id === selectedMemberId);
    return dm ? { displayName: `${dm.firstName} ${dm.lastName}`.trim(), memberCode: dm.memberCode } : null;
  }, [demo, demoState.members, selectedMemberId]);

  useEffect(() => {
    if (demo || !authenticated || !selectedMemberId) return;
    let active = true;
    void Promise.all([
      listInvoices(apiFetch, { memberId: selectedMemberId, status: "outstanding", limit: 20 }),
      getMember(apiFetch, selectedMemberId),
    ])
      .then(([invoicePage, memberDetail]) => {
        if (!active) return;
        setServerOpenInvoices(invoicePage.items);
        setSelectedMemberMeta({
          displayName: `${memberDetail.firstName} ${memberDetail.lastName}`.trim(),
          memberCode: memberDetail.memberCode,
        });
        setCurrency(memberDetail.currency || "INR");
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, ledgerTick, selectedMemberId]);

  const openInvoices = demo ? demoOpenInvoices : selectedMemberId ? serverOpenInvoices : [];
  const memberMeta = demo ? demoMemberMeta : selectedMemberMeta;
  const totalOpenDueMinor = openInvoices.reduce((s, i) => s + i.outstandingMinor, 0);

  const activePlan = demo
    ? demoPlans.find((p) => p.versions.some((v) => v.id === effectivePlanVersionId))
    : serverPlans.find((p) => p.versions.some((v) => v.id === effectivePlanVersionId));
  const activePlanVersion = activePlan?.versions.find((v) => v.id === effectivePlanVersionId);
  const previewEndDate = activePlanVersion ? addDaysIso(effectiveStartDate, activePlanVersion.durationDays - 1) : "—";
  const discountMinor = canDiscount ? Math.max(0, Math.round(Number(discountMajor || "0") * 100)) : 0;
  const priceMinor = activePlanVersion?.priceMinor ?? 0;
  const payableMinor = Math.max(0, priceMinor - discountMinor);
  const planCurrency = activePlanVersion?.currency ?? currency;
  const collectAmount = amountOverride ?? toMajor(payableMinor);
  const collectAmountMinor = Math.round(Number(collectAmount || "0") * 100);
  const hasPlans = demo ? demoPlans.length > 0 : serverPlans.length > 0;

  /** Records a payment against `target` and shows the paid invoice and receipt. */
  const collect = async (
    memberId: string,
    amountMinor: number,
    target: PaymentTarget | null,
    member: { name: string; code: string },
  ): Promise<boolean> => {
    if (demo) {
      const res = recordPayment({
        memberId,
        amountMinor,
        method,
        externalReference: externalReference.trim() || null,
      });
      if (!res.ok || !res.data) {
        setError(res.error ?? "Failed to record payment.");
        return false;
      }
      const demoInv =
        (target?.invoiceId ? demoState.invoices.find((i) => i.id === target.invoiceId) : null) ??
        demoState.invoices.find((i) => i.memberId === memberId);
      const total = demoInv?.totalMinor ?? target?.totalMinor ?? amountMinor;
      const before = target?.outstandingMinor ?? (demoInv ? getInvoiceOutstandingMinor(demoInv.id) : amountMinor);
      const remaining = Math.max(0, before - amountMinor);
      setGeneratedDoc({
        invoiceId: demoInv?.id ?? target?.invoiceId ?? null,
        invoiceNumber: demoInv?.number ?? target?.invoiceNumber ?? null,
        invoiceStatus: remaining === 0 ? "paid" : "partially_paid",
        issueDate: demoInv?.issueDate ?? demoState.todayGymDay,
        dueDate: demoInv?.dueDate ?? demoState.todayGymDay,
        totalMinor: total,
        allocatedMinor: total - remaining,
        outstandingMinor: remaining,
        lines: demoInv?.lines.map((l) => ({
          id: l.id,
          description: l.description,
          quantity: l.quantity,
          amountMinor: l.amountMinor,
        })),
        receiptNumber: `RCPT-${res.data.id.slice(-6).toUpperCase()}`,
        paymentId: res.data.id,
        branchName: demoState.branch.name,
        memberId,
        memberName: member.name,
        memberCode: member.code,
        amountPaidMinor: res.data.amountMinor,
        netAllocatedMinor: Math.min(res.data.amountMinor, before),
        unallocatedMinor: Math.max(0, res.data.amountMinor - before),
        currency: res.data.currency,
        method: res.data.method,
        reference: res.data.externalReference,
        issuedAt: res.data.receivedAt,
      });
      setExternalReference("");
      setStep("invoice");
      return true;
    }

    const allocations =
      target?.invoiceId && target.outstandingMinor > 0
        ? [{ invoiceId: target.invoiceId, amountMinor: Math.min(amountMinor, target.outstandingMinor) }]
        : undefined;
    const data = await recordServerPayment(apiFetch, {
      memberId,
      amountMinor,
      currency,
      method,
      externalReference: externalReference.trim() || null,
      ...(allocations ? { allocations } : {}),
    });
    const paidInvoiceId = data.allocations?.[0]?.invoiceId ?? target?.invoiceId ?? null;
    let fetched: {
      id: string;
      number: string;
      status: string;
      issueDate: string;
      dueDate: string;
      totalMinor: number;
      allocatedMinor: number;
      outstandingMinor: number;
      lines: GeneratedInvoiceLine[];
    } | null = null;
    if (paidInvoiceId) {
      try {
        fetched = await getInvoice(apiFetch, paidInvoiceId);
      } catch {
        // The receipt still prints from the payment if the invoice read fails.
      }
    }
    setGeneratedDoc({
      invoiceId: fetched?.id ?? paidInvoiceId,
      invoiceNumber: fetched?.number ?? target?.invoiceNumber ?? null,
      invoiceStatus: fetched?.status ?? "paid",
      issueDate: fetched?.issueDate ?? gymDay,
      dueDate: fetched?.dueDate ?? gymDay,
      totalMinor: fetched?.totalMinor ?? target?.totalMinor ?? data.payment.amountMinor,
      allocatedMinor: fetched?.allocatedMinor ?? data.payment.netAllocatedMinor,
      outstandingMinor: fetched?.outstandingMinor ?? 0,
      lines: fetched?.lines,
      receiptNumber: `RCPT-${data.payment.id.slice(-6).toUpperCase()}`,
      paymentId: data.payment.id,
      branchName: branchName || "Forge Branch",
      memberId,
      memberName: member.name,
      memberCode: member.code,
      amountPaidMinor: data.payment.amountMinor,
      netAllocatedMinor: data.payment.netAllocatedMinor,
      unallocatedMinor: data.payment.unallocatedMinor,
      currency: data.payment.currency,
      method: data.payment.method,
      reference: externalReference.trim() || null,
      issuedAt: `${gymDay}T${new Date().toISOString().slice(11, 19)}Z`,
    });
    setExternalReference("");
    setLedgerTick((t) => t + 1);
    setStep("invoice");
    return true;
  };

  const handleEnrollSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    if (!selectedMemberId) {
      setError("Select a member. New people are added on Add member first.");
      return;
    }
    if (!effectivePlanVersionId) {
      setError("Create or select an active membership plan first.");
      return;
    }
    if (discountMinor > 0 && !discountReason.trim()) {
      setError("Enter a reason for the discount.");
      return;
    }
    if (collectNow && (!Number.isFinite(collectAmountMinor) || collectAmountMinor <= 0)) {
      setError("Enter a positive payment amount, or untick Collect payment now.");
      return;
    }
    const discount = discountMinor > 0 ? { discountMinor, discountReason: discountReason.trim() } : {};

    setBusy(true);
    let summary: EnrolledSummary | null = null;
    try {
      if (demo) {
        const res = enrollMember({
          memberId: selectedMemberId,
          planVersionId: effectivePlanVersionId,
          startDate: effectiveStartDate,
          trainerId: trainerId || null,
          ...discount,
        });
        if (!res.ok || !res.data) {
          setError(res.error ?? "Enrollment failed.");
          return;
        }
        const { member, membership, invoice } = res.data;
        summary = {
          memberId: member.id,
          memberName: `${member.firstName} ${member.lastName}`.trim(),
          memberCode: member.memberCode,
          planLabel: activePlan?.name ?? "Membership plan",
          startDate: membership.startDate,
          endDate: membership.endDate,
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          totalMinor: invoice.totalMinor,
          currency: invoice.currency,
        };
      } else {
        const data = await enrollServerMember(apiFetch, {
          memberId: selectedMemberId,
          member: null,
          planVersionId: effectivePlanVersionId,
          startDate: effectiveStartDate,
          trainerId: trainerId || null,
          ...discount,
        });
        summary = {
          memberId: data.member.id,
          memberName: memberMeta?.displayName || data.member.memberCode,
          memberCode: data.member.memberCode,
          planLabel: activePlan?.name ?? "Membership plan",
          startDate: data.membership?.startDate ?? effectiveStartDate,
          endDate: data.membership?.endDate ?? previewEndDate,
          invoiceId: data.invoice.id,
          invoiceNumber: data.invoice.number,
          totalMinor: data.invoice.totalMinor,
          currency: data.invoice.currency,
        };
        setCurrency(data.invoice.currency || currency);
        setLedgerTick((t) => t + 1);
      }
      setEnrolled(summary);
      setDueAmount(toMajor(summary.totalMinor));
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Enrollment failed.");
      return;
    } finally {
      if (!collectNow || !summary) setBusy(false);
    }

    if (!collectNow || summary.totalMinor === 0) {
      setBusy(false);
      setStep("pay_now");
      setFeedback(`${summary.memberName} enrolled. Invoice ${summary.invoiceNumber} is open for payment.`);
      return;
    }
    try {
      await collect(
        summary.memberId,
        collectAmountMinor,
        {
          invoiceId: summary.invoiceId,
          invoiceNumber: summary.invoiceNumber,
          outstandingMinor: summary.totalMinor,
          totalMinor: summary.totalMinor,
        },
        { name: summary.memberName, code: summary.memberCode },
      );
    } catch (err) {
      // Enrollment stands; the payment can be retried from the next step.
      setStep("pay_now");
      setError(
        `${summary.memberName} is enrolled, but the payment failed: ${
          err instanceof ApiProblemError ? err.message : "please try again."
        }`,
      );
    } finally {
      setBusy(false);
    }
  };

  const payMinor =
    totalOpenDueMinor > 0 ? totalOpenDueMinor : (enrolled?.totalMinor ?? Math.round(Number(dueAmount || "0") * 100));

  const handleCollectDue = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    if (!selectedMemberId) {
      setError("Select a member before collecting payment.");
      return;
    }
    const amountMinor = Math.round(Number((dueAmount || toMajor(payMinor)) ?? "0") * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setError("Enter a positive payment amount.");
      return;
    }
    const first = enrolled
      ? (openInvoices.find((i) => i.id === enrolled.invoiceId) ?? null)
      : (openInvoices[0] ?? null);
    const target: PaymentTarget | null = first
      ? {
          invoiceId: first.id,
          invoiceNumber: first.number,
          outstandingMinor: first.outstandingMinor,
          totalMinor: first.totalMinor,
        }
      : enrolled
        ? {
            invoiceId: enrolled.invoiceId,
            invoiceNumber: enrolled.invoiceNumber,
            outstandingMinor: enrolled.totalMinor,
            totalMinor: enrolled.totalMinor,
          }
        : null;
    setBusy(true);
    try {
      await collect(selectedMemberId, amountMinor, target, {
        name: memberMeta?.displayName ?? enrolled?.memberName ?? "Member",
        code: memberMeta?.memberCode ?? enrolled?.memberCode ?? "",
      });
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Payment collection failed.");
    } finally {
      setBusy(false);
    }
  };

  const resetForNext = () => {
    setStep("enroll");
    setSelectedMemberId("");
    setSelectedMemberMeta(null);
    setTrainerId("");
    setDiscountMajor("");
    setDiscountReason("");
    setAmountOverride(null);
    setCollectNow(true);
    setEnrolled(null);
    setGeneratedDoc(null);
    setFeedback(null);
    setError(null);
  };

  const addMemberControl = onAddMember ? (
    <Button type="button" size="sm" variant="secondary" onClick={onAddMember}>
      <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Add member</span>
    </Button>
  ) : (
    <Button asChild size="sm" variant="secondary">
      <Link href="/members/new">
        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Add member</span>
      </Link>
    </Button>
  );

  return (
    <div className="space-y-5">
      <ol className="no-print flex flex-wrap items-center gap-2 text-xs" aria-label="Enrollment steps">
        {(
          [
            ["enroll", "1. Member & plan"],
            ["pay_now", "2. Payment"],
            ["invoice", "3. Invoice & receipt"],
          ] as const
        ).map(([id, label], index) => {
          const order = { enroll: 0, pay_now: 1, invoice: 2 } as const;
          const current = step === id;
          const done = order[step] > index;
          return (
            <li
              key={id}
              aria-current={current ? "step" : undefined}
              className={
                current
                  ? "rounded-full bg-[var(--color-accent-soft)] px-2.5 py-1 font-semibold text-[var(--color-accent-text)]"
                  : done
                    ? "px-2.5 py-1 font-medium text-[var(--color-success-text)]"
                    : "px-2.5 py-1 text-[var(--color-text-secondary)]"
              }
            >
              {label}
            </li>
          );
        })}
      </ol>

      {error ? (
        <p
          role="alert"
          className="no-print rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-xs font-medium text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p
          role="status"
          className="no-print rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-xs font-medium text-[var(--color-success-text)]"
        >
          {feedback}
        </p>
      ) : null}

      {step === "enroll" ? (
        <form onSubmit={handleEnrollSubmit} className="no-print grid gap-5 xl:grid-cols-12">
          <Card className="space-y-5 xl:col-span-8">
            <section className="space-y-3" aria-labelledby="enroll-member-heading">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle id="enroll-member-heading">Member</CardTitle>
                {addMemberControl}
              </div>
              <MemberCombobox
                id="hub-enroll-member"
                label="Select member"
                required
                value={selectedMemberId}
                onChange={(id, opt) => {
                  setSelectedMemberId(id);
                  if (!id) {
                    setSelectedMemberMeta(null);
                    setServerOpenInvoices([]);
                    return;
                  }
                  if (opt) setSelectedMemberMeta({ displayName: opt.displayName, memberCode: opt.memberCode ?? "" });
                }}
              />
              {selectedMemberId && totalOpenDueMinor > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-warning)]/45 bg-[var(--color-warning)]/10 px-3.5 py-2.5 text-xs">
                  <span>
                    Previous dues:{" "}
                    <strong className="tabular-nums">{formatMoneyMinor(totalOpenDueMinor, currency)}</strong> on{" "}
                    {openInvoices.length} invoice{openInvoices.length === 1 ? "" : "s"}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setDueAmount(toMajor(totalOpenDueMinor));
                      setStep("pay_now");
                    }}
                  >
                    Collect dues
                  </Button>
                </div>
              ) : null}
            </section>

            <section
              className="space-y-3 border-t border-[var(--color-border)] pt-4"
              aria-labelledby="enroll-plan-heading"
            >
              <CardTitle id="enroll-plan-heading">Plan</CardTitle>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="hub-enroll-plan" className={labelClass}>
                    Membership plan
                    <RequiredMark />
                  </label>
                  <select
                    id="hub-enroll-plan"
                    value={effectivePlanVersionId}
                    onChange={(e) => {
                      setPlanVersionId(e.target.value);
                      setAmountOverride(null);
                    }}
                    className={inputClass}
                  >
                    {!hasPlans ? <option value="">No active plans</option> : null}
                    {demo
                      ? demoPlans.map((p) => {
                          const v = p.versions.find((ver) => ver.id === p.currentVersionId);
                          return (
                            <option key={p.id} value={p.currentVersionId}>
                              {p.name}
                              {v ? ` · ${formatMoneyMinor(v.priceMinor, v.currency)} / ${v.durationDays} days` : ""}
                            </option>
                          );
                        })
                      : serverPlans.map((p) => {
                          const v = p.versions.at(-1);
                          if (!v) return null;
                          return (
                            <option key={v.id} value={v.id}>
                              {p.name} · {formatMoneyMinor(v.priceMinor, v.currency)} / {v.durationDays} days
                            </option>
                          );
                        })}
                  </select>
                </div>
                <div>
                  <label htmlFor="hub-enroll-start" className={labelClass}>
                    Start date
                  </label>
                  <input
                    id="hub-enroll-start"
                    type="date"
                    value={effectiveStartDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="hub-enroll-trainer" className={labelClass}>
                    Trainer
                  </label>
                  <select
                    id="hub-enroll-trainer"
                    value={trainerId}
                    onChange={(e) => setTrainerId(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">Unassigned</option>
                    {(demo ? demoState.trainers.filter((t) => t.status === "active") : serverTrainers).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {canDiscount ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="enr-discount" className={labelClass}>
                      Discount ({planCurrency})
                    </label>
                    <input
                      id="enr-discount"
                      type="number"
                      min="0"
                      step="0.01"
                      value={discountMajor}
                      onChange={(e) => {
                        setDiscountMajor(e.target.value);
                        setAmountOverride(null);
                      }}
                      className={`${inputClass} tabular-nums`}
                    />
                  </div>
                  {discountMinor > 0 ? (
                    <div className="sm:col-span-2">
                      <label htmlFor="enr-discount-reason" className={labelClass}>
                        Discount reason
                        <RequiredMark />
                      </label>
                      <input
                        id="enr-discount-reason"
                        required
                        maxLength={200}
                        value={discountReason}
                        onChange={(e) => setDiscountReason(e.target.value)}
                        className={inputClass}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
              {!demo && catalogLoaded && !hasPlans ? (
                <p className="rounded-xl border border-[var(--color-warning)]/50 bg-[var(--color-warning)]/10 p-3 text-xs">
                  This branch has no active plans.{" "}
                  <Link href="/plans" className="font-semibold text-[var(--color-accent-text)] hover:underline">
                    Create a plan
                  </Link>
                </p>
              ) : null}
            </section>

            <section
              className="space-y-3 border-t border-[var(--color-border)] pt-4"
              aria-labelledby="enroll-pay-heading"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle id="enroll-pay-heading">Payment</CardTitle>
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={collectNow}
                    onChange={(e) => setCollectNow(e.target.checked)}
                    className="h-4 w-4"
                  />
                  Collect payment now
                </label>
              </div>
              {collectNow ? (
                <PaymentFields
                  idPrefix="hub-pay"
                  currency={planCurrency}
                  amount={collectAmount}
                  onAmount={(value) => setAmountOverride(value)}
                  method={method}
                  onMethod={setMethod}
                  reference={externalReference}
                  onReference={setExternalReference}
                />
              ) : (
                <p className="text-xs text-[var(--color-text-secondary)]">
                  The invoice stays open and appears under dues.
                </p>
              )}
            </section>
          </Card>

          <Card className="space-y-3 self-start xl:col-span-4">
            <CardTitle className="text-sm">Summary</CardTitle>
            <dl className="space-y-2 text-xs">
              {(
                [
                  ["Member", memberMeta ? `${memberMeta.displayName} · ${memberMeta.memberCode}` : "—"],
                  ["Plan", activePlan?.name ?? "—"],
                  ["Period", `${formatDate(effectiveStartDate)} – ${formatDate(previewEndDate)}`],
                  ["Price", activePlanVersion ? formatMoneyMinor(priceMinor, planCurrency) : "—"],
                  ...(discountMinor > 0
                    ? ([["Discount", `− ${formatMoneyMinor(discountMinor, planCurrency)}`]] as const)
                    : []),
                ] as const
              ).map(([term, value]) => (
                <div
                  key={term}
                  className="flex items-center justify-between gap-3 border-b border-[var(--color-border)] pb-2"
                >
                  <dt className="text-[var(--color-text-secondary)]">{term}</dt>
                  <dd className="text-right font-medium text-[var(--color-text-primary)] tabular-nums">{value}</dd>
                </div>
              ))}
              <div className="flex items-center justify-between">
                <dt className="font-medium text-[var(--color-text-primary)]">Total</dt>
                <dd className="text-base font-bold text-[var(--color-accent-text)] tabular-nums">
                  {activePlanVersion ? formatMoneyMinor(payableMinor, planCurrency) : "—"}
                </dd>
              </div>
            </dl>
            <Button type="submit" className="w-full" disabled={busy || !effectivePlanVersionId}>
              {busy
                ? "Saving..."
                : collectNow && collectAmountMinor > 0
                  ? `Confirm enrollment & collect ${formatMoneyMinor(collectAmountMinor, planCurrency)}`
                  : "Confirm enrollment"}
            </Button>
            {onBack ? (
              <Button type="button" variant="secondary" className="w-full" onClick={onBack}>
                Cancel
              </Button>
            ) : null}
          </Card>
        </form>
      ) : null}

      {step === "pay_now" ? (
        <Card className="no-print space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-border)] pb-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                <CreditCard className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle>Collect payment</CardTitle>
                  <StatusBadge tone={payMinor > 0 ? "warning" : "active"} label={payMinor > 0 ? "Due" : "Settled"} />
                </div>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  {enrolled
                    ? `${enrolled.memberName} (${enrolled.memberCode}) · ${enrolled.planLabel} · ${formatDate(enrolled.startDate)} – ${formatDate(enrolled.endDate)}`
                    : memberMeta
                      ? `${memberMeta.displayName} (${memberMeta.memberCode})`
                      : ""}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-[11px] text-[var(--color-text-secondary)]">Total due</p>
              <p className="text-xl font-bold text-[var(--color-accent-text)] tabular-nums">
                {formatMoneyMinor(payMinor, currency)}
              </p>
            </div>
          </div>

          {!selectedMemberId ? (
            <MemberCombobox
              id="hub-pay-member"
              label="Select member"
              value={selectedMemberId}
              onChange={(id, opt) => {
                setSelectedMemberId(id);
                if (opt) setSelectedMemberMeta({ displayName: opt.displayName, memberCode: opt.memberCode ?? "" });
                if (demo && id) setDueAmount(toMajor(getMemberOutstandingMinor(id)));
              }}
            />
          ) : null}

          {openInvoices.length > 0 ? (
            <ul className="space-y-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
              {openInvoices.slice(0, 5).map((inv) => (
                <li key={inv.id} className="flex items-center justify-between">
                  <span>
                    {inv.number} · due {formatDate(inv.dueDate)}
                  </span>
                  <span className="font-semibold text-[var(--color-text-primary)] tabular-nums">
                    {formatMoneyMinor(inv.outstandingMinor, inv.currency)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}

          {payMinor > 0 ? (
            <form onSubmit={handleCollectDue} className="space-y-4">
              <PaymentFields
                idPrefix="due-pay"
                currency={currency}
                amount={dueAmount || toMajor(payMinor)}
                onAmount={setDueAmount}
                method={method}
                onMethod={setMethod}
                reference={externalReference}
                onReference={setExternalReference}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => (onBack && !enrolled ? onBack() : setStep("enroll"))}
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    <span>Back</span>
                  </Button>
                  {selectedMemberId ? (
                    <Button type="button" variant="secondary" onClick={() => onOpenAccount(selectedMemberId)}>
                      Pay later
                    </Button>
                  ) : null}
                </div>
                <Button type="submit" disabled={busy || !selectedMemberId}>
                  {busy ? "Saving..." : "Collect payment & print receipt"}
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap justify-end gap-2">
              {selectedMemberId ? (
                <Button type="button" variant="secondary" onClick={() => onOpenAccount(selectedMemberId)}>
                  View account
                </Button>
              ) : null}
              <Button type="button" onClick={() => setStep("enroll")}>
                Enroll in a plan
              </Button>
            </div>
          )}
        </Card>
      ) : null}

      {step === "invoice" && generatedDoc ? (
        <PaidInvoiceReceiptCard
          doc={generatedDoc}
          onBack={onBack}
          primaryActionLabel="Enroll another member"
          onPrimaryAction={resetForNext}
        />
      ) : null}
    </div>
  );
}
