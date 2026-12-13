"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CreditCard, UserCheck } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  PaidInvoiceReceiptCard,
  type GeneratedInvoiceDocument,
  type GeneratedInvoiceLine,
} from "@/components/billing/paid-invoice-receipt-card";
import { MemberCombobox } from "@/components/members/member-combobox";
import { useDemoStore } from "@/demo/demo-store";
import type { DemoPayment } from "@/demo/types";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { addDaysIso, formatMoneyMinor } from "@/lib/format";
import type { MemberOpenInvoice, ServerPlan } from "./types";

/* -------------------------------------------------------------------------- */
/* 1. ENROLL & PAY NOW -> GENERATED PAID INVOICE + RECEIPT                    */
/* -------------------------------------------------------------------------- */

interface ServerTrainerOpt {
  id: string;
  name: string;
  status: string;
}

interface EnrollmentConfirmationMeta {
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

export function MemberEnrollReceiptPanel({
  initialMemberId = "",
  initialStep,
  onOpenAccount,
  onBack,
}: {
  initialMemberId?: string;
  initialStep?: "enroll" | "pay_now";
  onOpenAccount: (memberId: string) => void;
  onBack?: () => void;
}) {
  const demo = isDemoMode();
  const { authenticated, branchId, branchName, apiFetch } = useSession();
  const {
    state: demoState,
    enrollMember,
    recordPayment,
    getMemberOutstandingMinor,
    getInvoiceOutstandingMinor,
  } = useDemoStore();

  const resolvedDefaultStep: "enroll" | "pay_now" = initialStep ?? (initialMemberId ? "pay_now" : "enroll");
  const [step, setStep] = useState<"enroll" | "pay_now" | "invoice">(resolvedDefaultStep);
  const [mode, setMode] = useState<"existing" | "new">(initialMemberId ? "existing" : "new");
  const [selectedMemberId, setSelectedMemberId] = useState(initialMemberId);
  const [prevInitialMemberId, setPrevInitialMemberId] = useState(initialMemberId);
  if (prevInitialMemberId !== initialMemberId) {
    setPrevInitialMemberId(initialMemberId);
    if (initialMemberId) {
      setSelectedMemberId(initialMemberId);
      setMode("existing");
      setStep(initialStep ?? "pay_now");
    }
  }
  const [selectedMemberMeta, setSelectedMemberMeta] = useState<{
    displayName: string;
    memberCode: string;
  } | null>(null);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");

  const [serverPlans, setServerPlans] = useState<ServerPlan[]>([]);
  const [serverTrainers, setServerTrainers] = useState<ServerTrainerOpt[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(demo);
  const [currency, setCurrency] = useState("INR");
  const [gymDay, setGymDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [planVersionId, setPlanVersionId] = useState("");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [trainerId, setTrainerId] = useState("");

  const [enrolledMeta, setEnrolledMeta] = useState<EnrollmentConfirmationMeta | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [serverOpenInvoices, setServerOpenInvoices] = useState<MemberOpenInvoice[]>([]);
  const [collectMajor, setCollectMajor] = useState("0");
  const [method, setMethod] = useState<DemoPayment["method"]>("upi_manual");
  const [externalReference, setExternalReference] = useState("");
  const [generatedDoc, setGeneratedDoc] = useState<GeneratedInvoiceDocument | null>(null);
  const [ledgerTick, setLedgerTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Load Server plans/trainers/gymDay
  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<{ items: ServerPlan[] }>("/api/v1/plans"),
      apiFetch<{ items: ServerTrainerOpt[] }>("/api/v1/trainers"),
      apiFetch<{ gymDay: string; currency: string }>("/api/v1/overview"),
    ])
      .then(([pl, tr, ov]) => {
        if (!active) return;
        const activePlans = pl.data.items.filter((p) => p.active && p.versions.length > 0);
        setServerPlans(activePlans);
        setServerTrainers(tr.data.items.filter((t) => t.status === "active"));
        setCurrency(ov.data.currency || "INR");
        setGymDay(ov.data.gymDay);
        setStartDate(ov.data.gymDay);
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

  // Ensure default plan & startDate in Demo Mode
  const demoPlans = useMemo(
    () => demoState.plans.filter((p) => p.active),
    [demoState.plans],
  );
  const effectivePlanVersionId = demo
    ? planVersionId || demoPlans[0]?.currentVersionId || ""
    : planVersionId;
  const effectiveStartDate = demo ? startDate || demoState.todayGymDay : startDate;

  // Derive Demo open invoices synchronously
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

  // Fetch Server open invoices asynchronously when member or ledgerTick changes
  useEffect(() => {
    if (demo || !authenticated || !selectedMemberId) return;
    let active = true;
    void Promise.all([
      apiFetch<{ items: MemberOpenInvoice[] }>(
        `/api/v1/invoices?memberId=${encodeURIComponent(selectedMemberId)}&status=outstanding&limit=20`,
      ),
      apiFetch<{ id: string; memberCode: string; firstName: string; lastName: string; currency: string }>(
        `/api/v1/members/${encodeURIComponent(selectedMemberId)}`,
      ),
    ])
      .then(([invRes, memRes]) => {
        if (!active) return;
        setServerOpenInvoices(invRes.data.items);
        setSelectedMemberMeta({
          displayName: `${memRes.data.firstName} ${memRes.data.lastName}`.trim(),
          memberCode: memRes.data.memberCode,
        });
        setCurrency(memRes.data.currency || "INR");
        const totalOut = invRes.data.items.reduce((sum, i) => sum + i.outstandingMinor, 0);
        setCollectMajor(totalOut > 0 ? (totalOut / 100).toFixed(2).replace(/\.00$/, "") : "0");
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, ledgerTick, selectedMemberId]);

  const openInvoices = demo ? demoOpenInvoices : selectedMemberId ? serverOpenInvoices : [];
  const effectiveMemberMeta = demo ? demoMemberMeta : selectedMemberMeta;
  const totalOpenDueMinor = openInvoices.reduce((s, i) => s + i.outstandingMinor, 0);

  const activePlan = demo
    ? demoPlans.find((p) => p.versions.some((v) => v.id === effectivePlanVersionId))
    : serverPlans.find((p) => p.versions.some((v) => v.id === effectivePlanVersionId));
  const activePlanVersion = activePlan?.versions.find((v) => v.id === effectivePlanVersionId);
  const previewEndDate = activePlanVersion
    ? addDaysIso(effectiveStartDate, activePlanVersion.durationDays - 1)
    : "—";

  const handleEnrollSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    if (mode === "existing" && !selectedMemberId) {
      setError("Select an existing member or switch to New member.");
      return;
    }
    if (!effectivePlanVersionId) {
      setError("Create or select an active membership plan first.");
      return;
    }

    if (demo) {
      const res = enrollMember({
        memberId: mode === "existing" ? selectedMemberId : null,
        newMember:
          mode === "new"
            ? {
                firstName: firstName.trim(),
                lastName: lastName.trim(),
                phone: phone.trim() || null,
                email: email.trim() || null,
                notes: null,
              }
            : undefined,
        planVersionId: effectivePlanVersionId,
        startDate: effectiveStartDate,
        trainerId: trainerId || null,
      });
      if (!res.ok || !res.data) {
        setError(res.error ?? "Enrollment failed.");
        return;
      }
      const { member, membership, invoice } = res.data;
      setMode("existing");
      setSelectedMemberId(member.id);
      setEnrolledMeta({
        memberId: member.id,
        memberName: `${member.firstName} ${member.lastName}`.trim(),
        memberCode: member.memberCode,
        planLabel: activePlan?.name ?? "Membership Plan",
        startDate: membership.startDate,
        endDate: membership.endDate,
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        totalMinor: invoice.totalMinor,
        currency: invoice.currency,
      });
      setCollectMajor((invoice.totalMinor / 100).toFixed(2).replace(/\.00$/, ""));
      setCheckoutOpen(false);
      setGeneratedDoc(null);
      setStep("pay_now");
      setFeedback(
        `${member.firstName} ${member.lastName} enrolled cleanly! Click Pay now below to complete billing and generate the paid invoice.`,
      );
      return;
    }

    setBusy(true);
    try {
      const { data } = await apiFetch<{
        member: { id: string; memberCode: string };
        membership: { id: string; startDate: string; endDate: string };
        invoice: { id: string; number: string; totalMinor: number; currency: string };
      }>("/api/v1/enrollments", {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: {
          memberId: mode === "existing" ? selectedMemberId : null,
          member:
            mode === "new"
              ? {
                  firstName: firstName.trim(),
                  lastName: lastName.trim(),
                  phone: phone.trim() || null,
                  email: email.trim() || null,
                  notes: null,
                  legacyReference: null,
                  allowDuplicatePhone: false,
                  duplicatePhoneReason: null,
                }
              : null,
          planVersionId: effectivePlanVersionId,
          startDate: effectiveStartDate,
          trainerId: trainerId || null,
        },
      });
      const memberLabel =
        mode === "new"
          ? `${firstName.trim()} ${lastName.trim()}`.trim()
          : effectiveMemberMeta?.displayName || data.member.memberCode;
      setMode("existing");
      setSelectedMemberId(data.member.id);
      setSelectedMemberMeta({
        displayName: memberLabel,
        memberCode: data.member.memberCode,
      });
      setCurrency(data.invoice.currency || currency);
      setEnrolledMeta({
        memberId: data.member.id,
        memberName: memberLabel,
        memberCode: data.member.memberCode,
        planLabel: activePlan?.name ?? "Membership Plan",
        startDate: data.membership?.startDate ?? effectiveStartDate,
        endDate: data.membership?.endDate ?? previewEndDate,
        invoiceId: data.invoice.id,
        invoiceNumber: data.invoice.number,
        totalMinor: data.invoice.totalMinor,
        currency: data.invoice.currency,
      });
      setCollectMajor((data.invoice.totalMinor / 100).toFixed(2).replace(/\.00$/, ""));
      setCheckoutOpen(false);
      setGeneratedDoc(null);
      setLedgerTick((t) => t + 1);
      setStep("pay_now");
      setFeedback(
        `Enrollment confirmed (${data.invoice.number})! Click Pay now to collect payment and generate the finalized invoice.`,
      );
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Enrollment failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleCollectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    if (!selectedMemberId) {
      setError("Select a member before collecting payment.");
      return;
    }
    const amountMinor = Math.round(Number(collectMajor || "0") * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setError("Enter a positive payment amount.");
      return;
    }

    const targetInvoiceId = enrolledMeta?.invoiceId ?? openInvoices[0]?.id ?? null;

    if (demo) {
      const res = recordPayment({
        memberId: selectedMemberId,
        amountMinor,
        method,
        externalReference: externalReference.trim() || null,
      });
      if (!res.ok || !res.data) {
        setError(res.error ?? "Failed to record payment.");
        return;
      }
      const dm = demoState.members.find((m) => m.id === selectedMemberId);
      const demoInv =
        (targetInvoiceId ? demoState.invoices.find((i) => i.id === targetInvoiceId) : null) ??
        demoState.invoices.find((i) => i.memberId === selectedMemberId);
      const demoInvTotal = demoInv?.totalMinor ?? amountMinor;
      const demoInvRemaining = demoInv
        ? Math.max(0, getInvoiceOutstandingMinor(demoInv.id) - amountMinor)
        : 0;
      const demoAllocated = demoInvTotal - demoInvRemaining;

      setGeneratedDoc({
        invoiceId: demoInv?.id ?? null,
        invoiceNumber: demoInv?.number ?? null,
        invoiceStatus: demoInvRemaining === 0 ? "paid" : "partially_paid",
        issueDate: demoInv?.issueDate ?? demoState.todayGymDay,
        dueDate: demoInv?.dueDate ?? demoState.todayGymDay,
        totalMinor: demoInvTotal,
        allocatedMinor: demoAllocated,
        outstandingMinor: demoInvRemaining,
        lines: demoInv?.lines.map((l) => ({
          id: l.id,
          description: l.description,
          quantity: l.quantity,
          amountMinor: l.amountMinor,
        })),
        receiptNumber: `RCPT-${res.data.id.slice(-6).toUpperCase()}`,
        paymentId: res.data.id,
        branchName: demoState.branch.name,
        memberId: selectedMemberId,
        memberName: dm ? `${dm.firstName} ${dm.lastName}`.trim() : effectiveMemberMeta?.displayName ?? "Member",
        memberCode: dm?.memberCode ?? effectiveMemberMeta?.memberCode ?? "",
        amountPaidMinor: res.data.amountMinor,
        netAllocatedMinor: Math.min(res.data.amountMinor, demoInvTotal),
        unallocatedMinor: Math.max(0, res.data.amountMinor - demoInvTotal),
        currency: res.data.currency,
        method: res.data.method,
        reference: res.data.externalReference,
        issuedAt: res.data.receivedAt,
      });
      setExternalReference("");
      setCheckoutOpen(false);
      setStep("invoice");
      setFeedback("Payment successful! Official invoice & fee receipt generated below.");
      return;
    }

    setBusy(true);
    try {
      const targetInvoiceOut =
        openInvoices.find((i) => i.id === targetInvoiceId)?.outstandingMinor ??
        enrolledMeta?.totalMinor ??
        0;
      const explicitAllocations =
        targetInvoiceId && targetInvoiceOut > 0
          ? [{ invoiceId: targetInvoiceId, amountMinor: Math.min(amountMinor, targetInvoiceOut) }]
          : undefined;

      const { data } = await apiFetch<{
        payment: {
          id: string;
          amountMinor: number;
          netAllocatedMinor: number;
          unallocatedMinor: number;
          currency: string;
          method: string;
        };
        allocations: { invoiceId: string }[];
      }>("/api/v1/payments", {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: {
          memberId: selectedMemberId,
          amountMinor,
          currency,
          method,
          externalReference: externalReference.trim() || null,
          ...(explicitAllocations ? { allocations: explicitAllocations } : {}),
        },
      });

      const paidInvoiceId = data.allocations?.[0]?.invoiceId ?? targetInvoiceId;
      type FetchedInvoicePayload = {
        id: string;
        number: string;
        status: string;
        issueDate: string;
        dueDate: string;
        totalMinor: number;
        allocatedMinor: number;
        outstandingMinor: number;
        lines: GeneratedInvoiceLine[];
      };
      let fetchedInv: FetchedInvoicePayload | null = null;
      if (paidInvoiceId) {
        try {
          const invRes = await apiFetch<FetchedInvoicePayload>(`/api/v1/invoices/${encodeURIComponent(paidInvoiceId)}`);
          fetchedInv = invRes.data;
        } catch {
          // Graceful fallback to payment metadata if invoice lookup fails transiently
        }
      }

      setGeneratedDoc({
        invoiceId: fetchedInv?.id ?? paidInvoiceId ?? null,
        invoiceNumber: fetchedInv?.number ?? enrolledMeta?.invoiceNumber ?? null,
        invoiceStatus: fetchedInv?.status ?? "paid",
        issueDate: fetchedInv?.issueDate ?? gymDay,
        dueDate: fetchedInv?.dueDate ?? gymDay,
        totalMinor: fetchedInv?.totalMinor ?? enrolledMeta?.totalMinor ?? data.payment.amountMinor,
        allocatedMinor: fetchedInv?.allocatedMinor ?? data.payment.netAllocatedMinor,
        outstandingMinor: fetchedInv?.outstandingMinor ?? 0,
        lines: fetchedInv?.lines,
        receiptNumber: `RCPT-${data.payment.id.slice(-6).toUpperCase()}`,
        paymentId: data.payment.id,
        branchName: branchName || "Forge Branch",
        memberId: selectedMemberId,
        memberName: effectiveMemberMeta?.displayName ?? enrolledMeta?.memberName ?? "Member",
        memberCode: effectiveMemberMeta?.memberCode ?? enrolledMeta?.memberCode ?? "",
        amountPaidMinor: data.payment.amountMinor,
        netAllocatedMinor: data.payment.netAllocatedMinor,
        unallocatedMinor: data.payment.unallocatedMinor,
        currency: data.payment.currency,
        method: data.payment.method,
        reference: externalReference.trim() || null,
        issuedAt: `${gymDay}T${new Date().toISOString().slice(11, 19)}Z`,
      });
      setExternalReference("");
      setCheckoutOpen(false);
      setLedgerTick((t) => t + 1);
      setStep("invoice");
      setFeedback("Payment successful! Paid invoice and receipt generated below.");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Payment collection failed.");
    } finally {
      setBusy(false);
    }
  };

  const resetForNextEnrollment = () => {
    setStep("enroll");
    setMode("new");
    setSelectedMemberId("");
    setSelectedMemberMeta(null);
    setFirstName("");
    setLastName("");
    setPhone("");
    setEmail("");
    setTrainerId("");
    setEnrolledMeta(null);
    setGeneratedDoc(null);
    setCheckoutOpen(false);
    setFeedback(null);
    setError(null);
  };

  const currentPayMinor =
    totalOpenDueMinor > 0
      ? totalOpenDueMinor
      : enrolledMeta?.totalMinor ?? Math.round(Number(collectMajor || "0") * 100);

  return (
    <div className="space-y-5">
      {/* Workflow Stepper */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={
              step === "enroll"
                ? "rounded-full bg-[var(--color-accent-soft)] px-2.5 py-1 font-semibold text-[var(--color-accent-text)]"
                : "font-medium text-[var(--color-success-text)]"
            }
          >
            1. Enroll &amp; Plan
          </span>
          <span aria-hidden="true" className="text-[var(--color-text-secondary)]">→</span>
          <span
            className={
              step === "pay_now"
                ? "rounded-full bg-[var(--color-accent-soft)] px-2.5 py-1 font-semibold text-[var(--color-accent-text)]"
                : step === "invoice"
                  ? "font-medium text-[var(--color-success-text)]"
                  : "text-[var(--color-text-secondary)]"
            }
          >
            2. Pay Now
          </span>
          <span aria-hidden="true" className="text-[var(--color-text-secondary)]">→</span>
          <span
            className={
              step === "invoice"
                ? "rounded-full bg-[var(--color-success-bg)] px-2.5 py-1 font-semibold text-[var(--color-success-text)]"
                : "text-[var(--color-text-secondary)]"
            }
          >
            3. Invoice &amp; Receipt
          </span>
        </div>

        <div className="flex items-center gap-2">
          {step === "pay_now" ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => (onBack && !enrolledMeta ? onBack() : setStep("enroll"))}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{enrolledMeta ? "Back to Enroll" : "Back"}</span>
            </Button>
          ) : step === "enroll" && onBack ? (
            <Button type="button" size="sm" variant="secondary" onClick={onBack}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back</span>
            </Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <p role="alert" className="no-print rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-xs font-medium text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="no-print rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-xs font-medium text-[var(--color-success-text)]">
          {feedback}
        </p>
      ) : null}

      {/* STEP 1: ENROLL MEMBER & SELECT PLAN */}
      {step === "enroll" ? (
        <div className="no-print grid gap-5 xl:grid-cols-12">
          <Card className="space-y-4 xl:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                  <UserCheck className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <CardTitle>Step 1 · Enroll Member &amp; Plan</CardTitle>
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Creates membership and unlocks instant Pay Now checkout to generate a paid invoice.
                  </p>
                </div>
              </div>
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "new" ? "primary" : "secondary"}
                  onClick={() => setMode("new")}
                >
                  New member
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "existing" ? "primary" : "secondary"}
                  onClick={() => setMode("existing")}
                >
                  Existing member
                </Button>
              </div>
            </div>

            <form onSubmit={handleEnrollSubmit} className="space-y-4">
              {mode === "existing" ? (
                <div className="space-y-2">
                  <MemberCombobox
                    id="hub-enroll-member"
                    label="Select member"
                    value={selectedMemberId}
                    onChange={(id, opt) => {
                      setSelectedMemberId(id);
                      if (!id) {
                        setSelectedMemberMeta(null);
                        setServerOpenInvoices([]);
                        setCollectMajor("0");
                        return;
                      }
                      if (demo) {
                        const out = getMemberOutstandingMinor(id);
                        setCollectMajor(out > 0 ? (out / 100).toFixed(2).replace(/\.00$/, "") : "0");
                      }
                      if (opt) {
                        setSelectedMemberMeta({
                          displayName: opt.displayName,
                          memberCode: opt.memberCode ?? "",
                        });
                      }
                    }}
                  />
                  {selectedMemberId && totalOpenDueMinor > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-warning)]/45 bg-[var(--color-warning)]/10 px-3.5 py-2.5 text-xs">
                      <span>
                        <strong>{effectiveMemberMeta?.displayName ?? "Member"}</strong> already has{" "}
                        <strong className="tabular-nums">
                          {formatMoneyMinor(totalOpenDueMinor, currency)}
                        </strong>{" "}
                        pending across {openInvoices.length} open invoice{openInvoices.length === 1 ? "" : "s"}.
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setCheckoutOpen(true);
                          setStep("pay_now");
                        }}
                      >
                        Pay now ({formatMoneyMinor(totalOpenDueMinor, currency)})
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="hub-enr-first" className="mb-1 block text-xs font-medium">
                      First name (required)
                    </label>
                    <input
                      id="hub-enr-first"
                      required
                      placeholder="First name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="hub-enr-last" className="mb-1 block text-xs font-medium">
                      Last name (required)
                    </label>
                    <input
                      id="hub-enr-last"
                      required
                      placeholder="Last name"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="hub-enr-phone" className="mb-1 block text-xs font-medium">
                      Phone
                    </label>
                    <input
                      id="hub-enr-phone"
                      placeholder="Phone (+91...)"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="hub-enr-email" className="mb-1 block text-xs font-medium">
                      Email (optional)
                    </label>
                    <input
                      id="hub-enr-email"
                      type="email"
                      placeholder="member@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                    />
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="hub-enroll-plan" className="mb-1 block text-xs font-medium">
                    Membership plan (required)
                  </label>
                  <select
                    id="hub-enroll-plan"
                    value={effectivePlanVersionId}
                    onChange={(e) => setPlanVersionId(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-sm"
                  >
                    {(demo ? demoPlans.length === 0 : serverPlans.length === 0) ? (
                      <option value="">No active plans available</option>
                    ) : null}
                    {demo
                      ? demoPlans.map((p) => {
                          const v = p.versions.find((ver) => ver.id === p.currentVersionId);
                          return (
                            <option key={p.id} value={p.currentVersionId}>
                              {p.name} ({v ? `${formatMoneyMinor(v.priceMinor, v.currency)} / ${v.durationDays}d` : ""})
                            </option>
                          );
                        })
                      : serverPlans.map((p) => {
                          const v = p.versions.at(-1);
                          if (!v) return null;
                          return (
                            <option key={v.id} value={v.id}>
                              {p.name} ({formatMoneyMinor(v.priceMinor, v.currency)} / {v.durationDays}d)
                            </option>
                          );
                        })}
                  </select>
                </div>
                <div>
                  <label htmlFor="hub-enroll-start" className="mb-1 block text-xs font-medium">
                    Start date (ends {previewEndDate})
                  </label>
                  <input
                    id="hub-enroll-start"
                    type="date"
                    value={effectiveStartDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-2.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="hub-enroll-trainer" className="mb-1 block text-xs font-medium">
                    Trainer (optional)
                  </label>
                  <select
                    id="hub-enroll-trainer"
                    value={trainerId}
                    onChange={(e) => setTrainerId(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-sm"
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

              {!demo && catalogLoaded && serverPlans.length === 0 ? (
                <div className="rounded-xl border border-[var(--color-warning)]/50 bg-[var(--color-warning)]/10 p-3 text-xs">
                  <p className="font-semibold text-[var(--color-text-primary)]">
                    No active membership plans found in this branch
                  </p>
                  <p className="mt-1 text-[var(--color-text-secondary)]">
                    New Server branches start clean without pre-seeded demo plans. Create a plan first to unlock enrollments.
                  </p>
                  <Link
                    href="/plans"
                    className="mt-2 inline-flex items-center font-semibold text-[var(--color-accent-text)] hover:underline"
                  >
                    Create your first plan →
                  </Link>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--color-border)] pt-3">
                <Button type="submit" disabled={busy || !effectivePlanVersionId}>
                  {busy ? "Enrolling..." : "Confirm Enrollment →"}
                </Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-3 xl:col-span-4">
            <CardTitle className="text-sm">Live Enrollment Summary</CardTitle>
            <dl className="space-y-2 text-xs">
              <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
                <dt className="text-[var(--color-text-secondary)]">Plan selected</dt>
                <dd className="font-semibold text-[var(--color-text-primary)]">
                  {activePlan?.name ?? "None"}
                </dd>
              </div>
              <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
                <dt className="text-[var(--color-text-secondary)]">Coverage</dt>
                <dd className="tabular-nums font-medium text-[var(--color-text-primary)]">
                  {effectiveStartDate} → {previewEndDate}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[var(--color-text-secondary)]">Payable total</dt>
                <dd className="tabular-nums text-sm font-bold text-[var(--color-accent-text)]">
                  {activePlanVersion
                    ? formatMoneyMinor(activePlanVersion.priceMinor, activePlanVersion.currency)
                    : "—"}
                </dd>
              </div>
            </dl>
            <p className="rounded-lg bg-[var(--color-bg-subtle)] p-2.5 text-[11px] text-[var(--color-text-secondary)]">
              After confirming enrollment, use <strong>Pay now</strong> to collect payment and automatically generate the paid invoice &amp; printable receipt.
            </p>
          </Card>
        </div>
      ) : null}

      {/* STEP 2: ENROLLED SUMMARY -> PAY NOW BUTTON + CHECKOUT */}
      {step === "pay_now" ? (
        <Card className="no-print space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-border)] pb-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                <CreditCard className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle>
                    {enrolledMeta ? "Enrollment Confirmed — Payment Ready" : "Collect Member Payment"}
                  </CardTitle>
                  <StatusBadge tone={currentPayMinor > 0 ? "warning" : "active"} label={currentPayMinor > 0 ? "Payment pending" : "Settled"} />
                </div>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  {enrolledMeta
                    ? `${enrolledMeta.memberName} (${enrolledMeta.memberCode}) · ${enrolledMeta.planLabel} (${enrolledMeta.startDate} → ${enrolledMeta.endDate})`
                    : `${effectiveMemberMeta?.displayName ?? selectedMemberId}${effectiveMemberMeta?.memberCode ? ` (${effectiveMemberMeta.memberCode})` : ""}`}
                </p>
              </div>
            </div>

            <div className="text-right">
              <p className="text-[11px] text-[var(--color-text-secondary)]">Total Due</p>
              <p className="tabular-nums text-xl font-bold text-[var(--color-accent-text)]">
                {formatMoneyMinor(currentPayMinor, currency)}
              </p>
            </div>
          </div>

          {openInvoices.length > 0 ? (
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs">
              <p className="mb-1.5 font-semibold text-[var(--color-text-primary)]">
                Pending charge{openInvoices.length === 1 ? "" : "s"} to settle:
              </p>
              <ul className="space-y-1 text-[var(--color-text-secondary)]">
                {openInvoices.slice(0, 5).map((inv) => (
                  <li key={inv.id} className="flex items-center justify-between">
                    <span>
                      {inv.number} · due {inv.dueDate}
                    </span>
                    <span className="tabular-nums font-semibold text-[var(--color-text-primary)]">
                      {formatMoneyMinor(inv.outstandingMinor, inv.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {!checkoutOpen ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => (onBack && !enrolledMeta ? onBack() : setStep("enroll"))}
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>{enrolledMeta ? "Back to Enroll" : "Back"}</span>
                </Button>
                {selectedMemberId ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => onOpenAccount(selectedMemberId)}
                  >
                    Pay later · View account
                  </Button>
                ) : null}
              </div>

              {currentPayMinor > 0 ? (
                <Button
                  type="button"
                  onClick={() => {
                    setCheckoutOpen(true);
                    setCollectMajor(
                      (currentPayMinor / 100).toFixed(2).replace(/\.00$/, ""),
                    );
                  }}
                >
                  <CreditCard className="h-4 w-4" aria-hidden="true" />
                  <span>Pay now ({formatMoneyMinor(currentPayMinor, currency)})</span>
                </Button>
              ) : (
                <Button type="button" onClick={() => setStep("enroll")}>
                  Enroll in a plan →
                </Button>
              )}
            </div>
          ) : (
            <form
              onSubmit={handleCollectPayment}
              className="space-y-4 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)]/60 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                  Complete Payment to Generate Official Invoice
                </p>
                <button
                  type="button"
                  onClick={() => setCheckoutOpen(false)}
                  className="text-xs font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                >
                  Cancel checkout
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="hub-pay-amount" className="mb-1 block text-xs font-medium">
                    Amount received ({currency})
                  </label>
                  <input
                    id="hub-pay-amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={collectMajor}
                    onChange={(e) => setCollectMajor(e.target.value)}
                    className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="hub-pay-method" className="mb-1 block text-xs font-medium">
                    Payment method
                  </label>
                  <select
                    id="hub-pay-method"
                    value={method}
                    onChange={(e) => setMethod(e.target.value as DemoPayment["method"])}
                    className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-sm"
                  >
                    <option value="upi_manual">UPI</option>
                    <option value="cash">Cash</option>
                    <option value="card_manual">Card (POS)</option>
                    <option value="bank_transfer">Bank transfer</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="hub-pay-ref" className="mb-1 block text-xs font-medium">
                    Reference / UTR / Slip #
                  </label>
                  <input
                    id="hub-pay-ref"
                    value={externalReference}
                    onChange={(e) => setExternalReference(e.target.value)}
                    placeholder="e.g. UPI-432198"
                    className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setCheckoutOpen(false)}
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Back</span>
                </Button>
                <Button type="submit" disabled={busy || !selectedMemberId}>
                  {busy ? "Processing payment..." : "Confirm payment & generate invoice"}
                </Button>
              </div>
            </form>
          )}
        </Card>
      ) : null}

      {/* STEP 3: PAID INVOICE & RECEIPT GENERATED */}
      {step === "invoice" && generatedDoc ? (
        <PaidInvoiceReceiptCard
          doc={generatedDoc}
          onBack={onBack}
          primaryActionLabel="Enroll / Collect another"
          onPrimaryAction={resetForNextEnrollment}
        />
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
