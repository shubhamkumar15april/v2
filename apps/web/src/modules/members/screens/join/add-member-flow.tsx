"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Pencil } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { RequiredMark } from "@/shared/ui/required-mark";
import { EmptyState } from "@/shared/ui/empty-state";
import { FlowStepper } from "@/shared/ui/flow-stepper";
import { PageHeader } from "@/shared/layout/page-header";
import { MEMBERS_MENU, SecondaryLayout } from "@/shared/navigation";
import { enrollMember as enrollServerMember } from "@/modules/memberships";
import { recordPayment as recordServerPayment } from "@/modules/billing";
import { listPlans, listTrainers, type Plan, type Trainer } from "@/modules/catalog";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { getBranchOverview } from "@/shared/api/branch-overview";
import { addDaysIso, formatDate, formatMoneyMinor } from "@/shared/lib/format";
import { createMember as createServerMember } from "../../api/members";
import { MemberAddWorkspace, type MemberDraft } from "../../components/member-add-workspace";
import { JoinAlert, JoinLoading, joinHref, joinInputClass, joinLabelClass, toMajor, useJoinMember } from "./join-flow";
import {
  ADD_MEMBER_STEPS,
  EMPTY_PAYMENT,
  PAYMENT_METHODS,
  amountDueMinor,
  amountNowMinor,
  invoiceTotalMinor,
  membershipProblem,
  nextStep,
  paymentProblem,
  paymentSummary,
  previousStep,
  stepLabel,
  type AddMemberStepId,
  type MembershipDraft,
  type PaymentDraft,
  type PaymentMethod,
  type PlanOption,
} from "./add-member-model";

/** What Review saved, for the Complete step. */
interface Outcome {
  memberId: string;
  memberCode: string;
  displayName: string;
  membership: { id: string; startDate: string; endDate: string } | null;
  invoice: { id: string; number: string; totalMinor: number; currency: string } | null;
  paymentId: string;
  paidMinor: number;
  /** The member and invoice are saved but the payment was not: Complete offers to collect it. */
  paymentError: string | null;
}

/** Plans, trainers and the gym day the Membership step offers (demo store or the API). */
function useJoinCatalog() {
  const demo = isDemoMode();
  const { authenticated, apiFetch, branchId } = useSession();
  const { state } = useDemoStore();
  const [server, setServer] = useState<{ plans: Plan[]; trainers: Trainer[]; gymDay: string } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    Promise.all([listPlans(apiFetch), listTrainers(apiFetch), getBranchOverview(apiFetch)])
      .then(([plans, trainers, overview]) => {
        if (!active) return;
        setServer({
          plans: plans.filter((p) => p.active && p.versions.length > 0),
          trainers: trainers.filter((t) => t.status === "active"),
          gymDay: overview.gymDay,
        });
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo]);

  if (demo) {
    const plans: PlanOption[] = state.plans
      .filter((p) => p.active)
      .flatMap((p) => {
        const v = p.versions.find((ver) => ver.id === p.currentVersionId);
        return v
          ? [
              {
                planName: p.name,
                versionId: v.id,
                durationDays: v.durationDays,
                priceMinor: v.priceMinor,
                currency: v.currency,
              },
            ]
          : [];
      });
    const trainers = state.trainers.filter((t) => t.status === "active").map((t) => ({ id: t.id, name: t.name }));
    return { loaded: true, plans, trainers, gymDay: state.todayGymDay, currency: state.branch.currency };
  }
  const plans: PlanOption[] = (server?.plans ?? []).flatMap((p) => {
    const v = p.versions.at(-1);
    return v
      ? [
          {
            planName: p.name,
            versionId: v.id,
            durationDays: v.durationDays,
            priceMinor: v.priceMinor,
            currency: v.currency,
          },
        ]
      : [];
  });
  return {
    loaded: Boolean(server) || failed,
    plans,
    trainers: (server?.trainers ?? []).map((t) => ({ id: t.id, name: t.name })),
    gymDay: server?.gymDay ?? "",
    currency: plans[0]?.currency ?? "INR",
  };
}

function SummaryRow({ term, value, strong }: { term: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] py-2 last:border-b-0">
      <dt className="text-[var(--color-text-secondary)]">{term}</dt>
      <dd
        className={
          strong
            ? "text-right text-base font-bold text-[var(--color-accent-text)] tabular-nums"
            : "text-right font-medium text-[var(--color-text-primary)] tabular-nums"
        }
      >
        {value}
      </dd>
    </div>
  );
}

function ChoiceCard({
  name,
  value,
  checked,
  onChange,
  title,
  detail,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  detail: string;
}) {
  return (
    <label
      className={
        checked
          ? "flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--color-accent)] bg-[var(--color-accent-soft)] p-3.5"
          : "flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--color-border)] p-3.5 hover:bg-[var(--color-bg-subtle)]"
      }
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="mt-1" />
      <span>
        <span className="block text-sm font-semibold text-[var(--color-text-primary)]">{title}</span>
        <span className="block text-xs text-[var(--color-text-secondary)]">{detail}</span>
      </span>
    </label>
  );
}

/** Back on the left; Cancel and Next on the right. The same bar on every step. */
function StepActions({
  backTo,
  onBack,
  onCancel,
  next,
}: {
  backTo: AddMemberStepId | null;
  onBack: () => void;
  onCancel: () => void;
  next: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-4">
      {backTo ? (
        <Button type="button" variant="secondary" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to {stepLabel(backTo)}</span>
        </Button>
      ) : (
        <span />
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" allowOffline onClick={onCancel}>
          Cancel
        </Button>
        {next}
      </div>
    </div>
  );
}

function NextButton({ to, disabled }: { to: AddMemberStepId; disabled?: boolean }) {
  return (
    <Button type="submit" disabled={disabled}>
      <span>Next: {stepLabel(to)}</span>
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </Button>
  );
}

function AddMemberFlow({
  existingMemberId,
  leadId,
  initialKind,
  onRestart,
}: {
  existingMemberId: string;
  leadId: string;
  initialKind: "member" | "lead";
  onRestart: () => void;
}) {
  const router = useRouter();
  const demo = isDemoMode();
  const { apiFetch, user } = useSession();
  const { state: demoState, createMember: createDemoMember, enrollMember: enrollDemoMember } = useDemoStore();
  const role = demo ? demoState.activeRole : (user?.role ?? null);
  // WF-22: only Owner and Manager may discount; the server enforces it too.
  const canDiscount = role === "owner" || role === "manager";
  const catalog = useJoinCatalog();

  const [kind, setKind] = useState<"member" | "lead">(initialKind);
  const [existingId, setExistingId] = useState(existingMemberId);
  const { member: existing, loading: existingLoading, error: existingError } = useJoinMember(existingId);
  const [step, setStep] = useState<AddMemberStepId>(existingMemberId ? "membership" : "details");
  const [details, setDetails] = useState<MemberDraft | null>(null);
  const [membership, setMembership] = useState<MembershipDraft>({
    choice: "enroll",
    planVersionId: "",
    startDate: "",
    trainerId: "",
    discountMinor: 0,
    discountReason: "",
  });
  const [discountText, setDiscountText] = useState("");
  const [payment, setPayment] = useState<PaymentDraft>(EMPTY_PAYMENT);
  const [partialText, setPartialText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const choice = existingId ? "enroll" : membership.choice;
  const planVersionId = membership.planVersionId || catalog.plans[0]?.versionId || "";
  const plan = catalog.plans.find((p) => p.versionId === planVersionId) ?? null;
  const startDate = membership.startDate || catalog.gymDay;
  const endDate = plan && startDate ? addDaysIso(startDate, plan.durationDays - 1) : "";
  const currency = plan?.currency ?? existing?.currency ?? catalog.currency;
  const discountMinor = canDiscount ? membership.discountMinor : 0;
  const totalMinor = invoiceTotalMinor(plan, discountMinor);
  const money = (minor: number) => formatMoneyMinor(minor, currency);
  const trainerName = catalog.trainers.find((t) => t.id === membership.trainerId)?.name ?? "Unassigned";
  const displayName = existing?.displayName ?? (details ? `${details.firstName} ${details.lastName}`.trim() : "");
  const unsaved = !outcome && (details !== null || step !== (existingMemberId ? "membership" : "details"));

  // Nothing is saved before Review, so leaving the page loses the draft: the browser asks first.
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const exitHref = leadId
    ? `/leads/view?id=${encodeURIComponent(leadId)}`
    : existingMemberId
      ? `/members/view?id=${encodeURIComponent(existingMemberId)}`
      : "/members";

  const goTo = (to: AddMemberStepId) => {
    setProblem(null);
    setConfirmCancel(false);
    setStep(to);
  };
  const back = () => {
    const to = previousStep(step, choice);
    if (to === "details" && existingId) return;
    if (to) goTo(to);
  };
  const cancel = () => {
    if (unsaved) setConfirmCancel(true);
    else router.push(exitHref);
  };

  const submitMembership = (e: React.FormEvent) => {
    e.preventDefault();
    const err = membershipProblem(
      { ...membership, choice, planVersionId, startDate, discountMinor },
      catalog.plans.find((p) => p.versionId === planVersionId) ?? null,
    );
    if (err) {
      setProblem(err);
      return;
    }
    goTo(nextStep("membership", choice));
  };

  const submitPayment = (e: React.FormEvent) => {
    e.preventDefault();
    const err = paymentProblem(payment, totalMinor);
    if (err) {
      setProblem(err);
      return;
    }
    goTo("review");
  };

  /** Review: the one place anything is saved. */
  const confirm = async () => {
    setProblem(null);
    setBusy(true);
    const nowMinor = choice === "enroll" ? amountNowMinor(payment, totalMinor) : 0;
    const discount = discountMinor > 0 ? { discountMinor, discountReason: membership.discountReason.trim() } : {};
    const newMember = details
      ? {
          firstName: details.firstName,
          lastName: details.lastName,
          phone: details.phone || null,
          email: details.email || null,
          notes: details.notes || null,
        }
      : null;
    try {
      if (choice === "profile") {
        if (!newMember) return;
        if (demo) {
          const res = createDemoMember(newMember);
          if (!res.ok || !res.data) {
            setProblem(res.error ?? "Failed to create member.");
            return;
          }
          setOutcome({
            memberId: res.data.id,
            memberCode: res.data.memberCode,
            displayName,
            membership: null,
            invoice: null,
            paymentId: "",
            paidMinor: 0,
            paymentError: null,
          });
        } else {
          const data = await createServerMember(apiFetch, {
            ...newMember,
            legacyReference: null,
            allowDuplicatePhone: details?.allowDuplicatePhone ?? false,
            duplicatePhoneReason: details?.allowDuplicatePhone ? details.duplicatePhoneReason : null,
          });
          setOutcome({
            memberId: data.id,
            memberCode: data.memberCode ?? "",
            displayName,
            membership: null,
            invoice: null,
            paymentId: "",
            paidMinor: 0,
            paymentError: null,
          });
        }
        setStep("complete");
        return;
      }

      if (!plan) {
        setProblem("Create or select an active membership plan first.");
        return;
      }
      const reference = payment.reference.trim() || null;
      if (demo) {
        const res = enrollDemoMember({
          memberId: existingId || null,
          newMember: newMember ?? undefined,
          planVersionId: plan.versionId,
          startDate,
          trainerId: membership.trainerId || null,
          ...discount,
          payment:
            nowMinor > 0 ? { amountMinor: nowMinor, method: payment.method, externalReference: reference } : null,
        });
        if (!res.ok || !res.data) {
          setProblem(res.error ?? "Enrollment failed.");
          return;
        }
        const { member, membership: ms, invoice, payment: paid } = res.data;
        setOutcome({
          memberId: member.id,
          memberCode: member.memberCode,
          displayName: `${member.firstName} ${member.lastName}`.trim(),
          membership: { id: ms.id, startDate: ms.startDate, endDate: ms.endDate },
          invoice: {
            id: invoice.id,
            number: invoice.number,
            totalMinor: invoice.totalMinor,
            currency: invoice.currency,
          },
          paymentId: paid?.id ?? "",
          paidMinor: paid?.amountMinor ?? 0,
          paymentError: null,
        });
        setStep("complete");
        return;
      }

      // One call creates the member (when new), the membership and its invoice, in one transaction.
      const data = await enrollServerMember(apiFetch, {
        memberId: existingId || null,
        member: newMember
          ? {
              ...newMember,
              legacyReference: null,
              allowDuplicatePhone: details?.allowDuplicatePhone ?? false,
              duplicatePhoneReason: details?.allowDuplicatePhone ? details.duplicatePhoneReason : null,
            }
          : null,
        planVersionId: plan.versionId,
        startDate,
        trainerId: membership.trainerId || null,
        ...discount,
      });
      const saved: Outcome = {
        memberId: data.member.id,
        memberCode: data.member.memberCode,
        displayName,
        membership: { id: data.membership.id, startDate: data.membership.startDate, endDate: data.membership.endDate },
        invoice: {
          id: data.invoice.id,
          number: data.invoice.number,
          totalMinor: Number(data.invoice.totalMinor),
          currency: data.invoice.currency,
        },
        paymentId: "",
        paidMinor: 0,
        paymentError: null,
      };
      if (nowMinor > 0) {
        try {
          const paid = await recordServerPayment(apiFetch, {
            memberId: data.member.id,
            amountMinor: nowMinor,
            currency: data.invoice.currency,
            method: payment.method,
            externalReference: reference,
            allocations: [{ invoiceId: data.invoice.id, amountMinor: nowMinor }],
          });
          saved.paymentId = paid.payment.id;
          saved.paidMinor = nowMinor;
        } catch (err) {
          saved.paymentError = err instanceof ApiProblemError ? err.message : "The payment was not recorded.";
        }
      }
      setOutcome(saved);
      setStep("complete");
    } catch (err) {
      setProblem(err instanceof ApiProblemError ? err.message : "Saving failed. Nothing was saved; try again.");
    } finally {
      setBusy(false);
    }
  };

  const isNew = !existingMemberId;
  const title = kind === "lead" ? "Add lead" : isNew ? "Add member" : "Enroll member";
  const steps = ADD_MEMBER_STEPS.map((s) => ({
    id: s.id,
    label: s.id === "details" && existing ? `Member: ${existing.displayName}` : s.label,
    skipped: s.id === "payment" && choice === "profile" && (step === "review" || step === "complete"),
    // An existing member's details are not edited here, so that step stays done but can't be reopened.
    locked: s.id === "details" && Boolean(existingId),
  }));

  return (
    <div className="space-y-5">
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: "Members", href: "/members" },
          ...(leadId
            ? [
                {
                  label: displayName ? `Lead: ${displayName}` : "Lead",
                  href: `/leads/view?id=${encodeURIComponent(leadId)}`,
                },
              ]
            : existing && !leadId
              ? [{ label: existing.displayName, href: `/members/view?id=${encodeURIComponent(existing.id)}` }]
              : []),
          { label: title },
        ]}
      />
      <SecondaryLayout menu={MEMBERS_MENU} basePath="/members" filterLabel="Filter member tools">
        <div className="space-y-5">
          {kind === "member" ? (
            <FlowStepper
              steps={steps}
              current={step}
              label="Add member steps"
              onSelect={outcome ? undefined : (id) => goTo(id as AddMemberStepId)}
            />
          ) : null}

          {confirmCancel ? (
            <div
              role="alertdialog"
              aria-labelledby="add-member-cancel-title"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-warning)]/50 bg-[var(--color-warning-bg)] p-3.5 text-sm"
            >
              <p id="add-member-cancel-title" className="text-[var(--color-warning-text)]">
                <strong>Discard this {isNew ? "new member" : "enrollment"}?</strong> Nothing has been saved yet.
              </p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => setConfirmCancel(false)}>
                  Keep editing
                </Button>
                <Button type="button" size="sm" variant="danger" allowOffline onClick={() => router.push(exitHref)}>
                  Discard
                </Button>
              </div>
            </div>
          ) : null}

          {step === "details" ? (
            <MemberAddWorkspace
              initialKind={kind}
              draft={details}
              continueLabel={`Next: ${stepLabel("membership")}`}
              onKindChange={setKind}
              onCancel={cancel}
              onContinue={(draft) => {
                setDetails(draft);
                goTo("membership");
              }}
              onSelectExisting={(memberId, action) => {
                if (action === "account") {
                  router.push(`/members/view?id=${encodeURIComponent(memberId)}`);
                  return;
                }
                setDetails(null);
                setExistingId(memberId);
                goTo("membership");
              }}
            />
          ) : null}

          {step !== "details" && existingId && existingError ? <JoinAlert>{existingError}</JoinAlert> : null}

          {step === "membership" ? (
            existingId && existingLoading ? (
              <JoinLoading label="Loading member..." />
            ) : !catalog.loaded ? (
              <JoinLoading label="Loading plans..." />
            ) : (
              <form onSubmit={submitMembership} className="grid gap-5 xl:grid-cols-12" noValidate>
                <Card className="space-y-4 xl:col-span-8">
                  <CardTitle id="add-member-membership">Membership</CardTitle>
                  {isNew && !existingId ? (
                    <div
                      role="radiogroup"
                      aria-labelledby="add-member-membership"
                      className="grid gap-3 sm:grid-cols-2"
                    >
                      <ChoiceCard
                        name="membership-choice"
                        value="enroll"
                        checked={membership.choice === "enroll"}
                        onChange={() => setMembership((m) => ({ ...m, choice: "enroll" }))}
                        title="Enroll now"
                        detail="Choose a plan and dates. An invoice is created on Review."
                      />
                      <ChoiceCard
                        name="membership-choice"
                        value="profile"
                        checked={membership.choice === "profile"}
                        onChange={() => setMembership((m) => ({ ...m, choice: "profile" }))}
                        title="Save profile without enrollment"
                        detail="Save the person now and enroll them later from their profile."
                      />
                    </div>
                  ) : null}

                  {existing && existing.outstandingMinor > 0 ? (
                    <p className="rounded-xl border border-[var(--color-warning)]/45 bg-[var(--color-warning-bg)] px-3.5 py-2.5 text-xs text-[var(--color-warning-text)]">
                      Previous dues: <strong className="tabular-nums">{money(existing.outstandingMinor)}</strong>. They
                      stay on the account; collect them from Member balance.
                    </p>
                  ) : null}

                  {choice === "enroll" ? (
                    catalog.plans.length === 0 ? (
                      <EmptyState
                        title="This branch has no active plans"
                        description="Create a plan, then come back to enroll the member."
                        action={
                          <Button asChild size="sm">
                            <Link href="/plans">Create a plan</Link>
                          </Button>
                        }
                      />
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                          <label htmlFor="add-member-plan" className={joinLabelClass}>
                            Membership plan
                            <RequiredMark />
                          </label>
                          <select
                            id="add-member-plan"
                            value={planVersionId}
                            onChange={(e) => setMembership((m) => ({ ...m, planVersionId: e.target.value }))}
                            className={joinInputClass}
                          >
                            {catalog.plans.map((o) => (
                              <option key={o.versionId} value={o.versionId}>
                                {o.planName} · {formatMoneyMinor(o.priceMinor, o.currency)} / {o.durationDays} days
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="add-member-start" className={joinLabelClass}>
                            Start date
                            <RequiredMark />
                          </label>
                          <input
                            id="add-member-start"
                            type="date"
                            value={startDate}
                            onChange={(e) => setMembership((m) => ({ ...m, startDate: e.target.value }))}
                            className={joinInputClass}
                          />
                        </div>
                        <div>
                          <span className={joinLabelClass}>End date</span>
                          <p className="flex min-h-10 items-center text-sm text-[var(--color-text-primary)] tabular-nums">
                            {endDate ? formatDate(endDate) : "—"}
                            {plan ? (
                              <span className="ml-1.5 text-xs text-[var(--color-text-secondary)]">
                                ({plan.durationDays} days)
                              </span>
                            ) : null}
                          </p>
                        </div>
                        <div>
                          <label htmlFor="add-member-trainer" className={joinLabelClass}>
                            Trainer
                          </label>
                          <select
                            id="add-member-trainer"
                            value={membership.trainerId}
                            onChange={(e) => setMembership((m) => ({ ...m, trainerId: e.target.value }))}
                            className={joinInputClass}
                          >
                            <option value="">Unassigned</option>
                            {catalog.trainers.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        {canDiscount ? (
                          <div>
                            <label htmlFor="add-member-discount" className={joinLabelClass}>
                              Discount ({currency})
                            </label>
                            <input
                              id="add-member-discount"
                              type="number"
                              min="0"
                              step="0.01"
                              value={discountText}
                              onChange={(e) => {
                                setDiscountText(e.target.value);
                                const minor = Math.round(Number(e.target.value || "0") * 100);
                                setMembership((m) => ({
                                  ...m,
                                  discountMinor: Number.isFinite(minor) ? Math.max(0, minor) : 0,
                                }));
                              }}
                              className={`${joinInputClass} tabular-nums`}
                            />
                          </div>
                        ) : null}
                        {canDiscount && discountMinor > 0 ? (
                          <div className="sm:col-span-2">
                            <label htmlFor="add-member-discount-reason" className={joinLabelClass}>
                              Discount reason
                              <RequiredMark />
                            </label>
                            <input
                              id="add-member-discount-reason"
                              maxLength={200}
                              value={membership.discountReason}
                              onChange={(e) => setMembership((m) => ({ ...m, discountReason: e.target.value }))}
                              className={joinInputClass}
                            />
                          </div>
                        ) : null}
                      </div>
                    )
                  ) : (
                    <p className="text-sm text-[var(--color-text-secondary)]">
                      No plan, invoice or payment. You can enroll {details?.firstName || "them"} later from the profile.
                    </p>
                  )}
                  {problem ? <JoinAlert>{problem}</JoinAlert> : null}
                  <StepActions
                    backTo={existingId ? null : "details"}
                    onBack={back}
                    onCancel={cancel}
                    next={
                      <NextButton
                        to={nextStep("membership", choice)}
                        disabled={choice === "enroll" && catalog.plans.length === 0}
                      />
                    }
                  />
                </Card>

                {choice === "enroll" && plan ? (
                  <Card className="self-start xl:col-span-4">
                    <CardTitle className="text-sm">Charges</CardTitle>
                    <dl className="mt-2 text-xs">
                      <SummaryRow term="Plan" value={plan.planName} />
                      <SummaryRow
                        term="Period"
                        value={endDate ? `${formatDate(startDate)} – ${formatDate(endDate)}` : "—"}
                      />
                      <SummaryRow term="Price" value={money(plan.priceMinor)} />
                      {discountMinor > 0 ? <SummaryRow term="Discount" value={`− ${money(discountMinor)}`} /> : null}
                      <SummaryRow term="Invoice total" value={money(totalMinor)} strong />
                    </dl>
                  </Card>
                ) : null}
              </form>
            )
          ) : null}

          {step === "payment" ? (
            <form onSubmit={submitPayment} noValidate>
              <Card className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle id="add-member-payment">Payment</CardTitle>
                  <p className="text-sm text-[var(--color-text-secondary)]">
                    Invoice total{" "}
                    <strong className="text-[var(--color-text-primary)] tabular-nums">{money(totalMinor)}</strong>
                  </p>
                </div>
                <div role="radiogroup" aria-labelledby="add-member-payment" className="grid gap-3 md:grid-cols-3">
                  <ChoiceCard
                    name="payment-choice"
                    value="full"
                    checked={payment.choice === "full"}
                    onChange={() => setPayment((p) => ({ ...p, choice: "full" }))}
                    title="Collect payment"
                    detail={`Take the full ${money(totalMinor)} now.`}
                  />
                  <ChoiceCard
                    name="payment-choice"
                    value="partial"
                    checked={payment.choice === "partial"}
                    onChange={() => setPayment((p) => ({ ...p, choice: "partial" }))}
                    title="Record partial payment"
                    detail="Take part now; the rest stays due on the invoice."
                  />
                  <ChoiceCard
                    name="payment-choice"
                    value="later"
                    checked={payment.choice === "later"}
                    onChange={() => setPayment((p) => ({ ...p, choice: "later" }))}
                    title="Pay later"
                    detail="Nothing now; the invoice stays due under Member balance."
                  />
                </div>

                {payment.choice !== "later" ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="add-member-amount" className={joinLabelClass}>
                        Amount received ({currency}){payment.choice === "partial" ? <RequiredMark /> : null}
                      </label>
                      {payment.choice === "partial" ? (
                        <input
                          id="add-member-amount"
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={partialText}
                          onChange={(e) => {
                            setPartialText(e.target.value);
                            const minor = Math.round(Number(e.target.value || "0") * 100);
                            setPayment((p) => ({ ...p, partialMinor: Number.isFinite(minor) ? minor : 0 }));
                          }}
                          className={`${joinInputClass} tabular-nums`}
                        />
                      ) : (
                        <p
                          id="add-member-amount"
                          className="flex min-h-10 items-center text-sm font-semibold tabular-nums"
                        >
                          {toMajor(totalMinor)}
                        </p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="add-member-method" className={joinLabelClass}>
                        Payment method
                      </label>
                      <select
                        id="add-member-method"
                        value={payment.method}
                        onChange={(e) => setPayment((p) => ({ ...p, method: e.target.value as PaymentMethod }))}
                        className={joinInputClass}
                      >
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="add-member-reference" className={joinLabelClass}>
                        Reference (UTR / slip)
                      </label>
                      <input
                        id="add-member-reference"
                        value={payment.reference}
                        onChange={(e) => setPayment((p) => ({ ...p, reference: e.target.value }))}
                        className={joinInputClass}
                      />
                    </div>
                  </div>
                ) : null}
                {payment.choice === "partial" && payment.partialMinor > 0 && payment.partialMinor < totalMinor ? (
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    {money(amountDueMinor(payment, totalMinor))} stays due on the invoice.
                  </p>
                ) : null}
                {problem ? <JoinAlert>{problem}</JoinAlert> : null}
                <StepActions backTo="membership" onBack={back} onCancel={cancel} next={<NextButton to="review" />} />
              </Card>
            </form>
          ) : null}

          {step === "review" ? (
            <Card className="space-y-4">
              <CardTitle>Review</CardTitle>
              <p className="text-sm text-[var(--color-text-secondary)]">
                Check the details. Nothing is saved until you confirm.
              </p>
              <div className="grid gap-4 lg:grid-cols-2">
                <section aria-labelledby="review-member" className="rounded-xl border border-[var(--color-border)] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 id="review-member" className="text-sm font-semibold">
                      Member
                    </h3>
                    {!existingId ? (
                      <Button type="button" size="sm" variant="ghost" onClick={() => goTo("details")}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit member details</span>
                      </Button>
                    ) : null}
                  </div>
                  <dl className="mt-1 text-xs">
                    {existing ? (
                      <>
                        <SummaryRow term="Name" value={existing.displayName} />
                        <SummaryRow term="Member code" value={existing.memberCode} />
                      </>
                    ) : details ? (
                      <>
                        <SummaryRow term="Name" value={displayName} />
                        <SummaryRow term="Mobile" value={details.phone || "—"} />
                        <SummaryRow term="Email" value={details.email || "—"} />
                        {details.notes ? <SummaryRow term="Notes" value={details.notes} /> : null}
                        {details.allowDuplicatePhone ? (
                          <SummaryRow term="Shared phone" value={details.duplicatePhoneReason} />
                        ) : null}
                      </>
                    ) : null}
                  </dl>
                </section>

                <section
                  aria-labelledby="review-membership"
                  className="rounded-xl border border-[var(--color-border)] p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 id="review-membership" className="text-sm font-semibold">
                      Membership and charges
                    </h3>
                    <Button type="button" size="sm" variant="ghost" onClick={() => goTo("membership")}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit membership</span>
                    </Button>
                  </div>
                  <dl className="mt-1 text-xs">
                    {choice === "enroll" && plan ? (
                      <>
                        <SummaryRow term="Plan" value={plan.planName} />
                        <SummaryRow term="Period" value={`${formatDate(startDate)} – ${formatDate(endDate)}`} />
                        <SummaryRow term="Trainer" value={trainerName} />
                        <SummaryRow term="Price" value={money(plan.priceMinor)} />
                        {discountMinor > 0 ? (
                          <SummaryRow
                            term="Discount"
                            value={`− ${money(discountMinor)} (${membership.discountReason.trim()})`}
                          />
                        ) : null}
                        <SummaryRow term="Invoice total" value={money(totalMinor)} strong />
                      </>
                    ) : (
                      <SummaryRow term="Plan" value="None: profile only, enroll later" />
                    )}
                  </dl>
                </section>

                {choice === "enroll" ? (
                  <section
                    aria-labelledby="review-payment"
                    className="rounded-xl border border-[var(--color-border)] p-4 lg:col-span-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 id="review-payment" className="text-sm font-semibold">
                        Payment arrangement
                      </h3>
                      <Button type="button" size="sm" variant="ghost" onClick={() => goTo("payment")}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit payment</span>
                      </Button>
                    </div>
                    {(() => {
                      const summary = paymentSummary(payment, totalMinor, money);
                      return (
                        <p className="mt-2 text-sm">
                          <strong>{summary.title}.</strong> {summary.detail}
                        </p>
                      );
                    })()}
                  </section>
                ) : null}
              </div>
              {problem ? <JoinAlert>{problem}</JoinAlert> : null}
              <StepActions
                backTo={previousStep("review", choice)}
                onBack={back}
                onCancel={cancel}
                next={
                  <Button type="button" onClick={confirm} disabled={busy}>
                    {busy
                      ? "Saving..."
                      : choice === "profile"
                        ? "Create member"
                        : existingId
                          ? "Confirm enrollment"
                          : "Create member & enroll"}
                  </Button>
                }
              />
            </Card>
          ) : null}

          {step === "complete" && outcome ? (
            <CompleteStep outcome={outcome} leadId={leadId} onRestart={onRestart} />
          ) : null}
        </div>
      </SecondaryLayout>
    </div>
  );
}

function CompleteStep({ outcome, leadId, onRestart }: { outcome: Outcome; leadId: string; onRestart: () => void }) {
  const ids = {
    memberId: outcome.memberId,
    leadId,
    membershipId: outcome.membership?.id ?? "",
    invoiceId: outcome.invoice?.id ?? "",
    paymentId: outcome.paymentId,
  };
  const profileHref = `/members/view?id=${encodeURIComponent(outcome.memberId)}`;
  const invoice = outcome.invoice;
  const money = (minor: number) => formatMoneyMinor(minor, invoice?.currency ?? "INR");
  const dueMinor = invoice ? Math.max(0, invoice.totalMinor - outcome.paidMinor) : 0;
  return (
    <Card className="space-y-5">
      <div className="flex items-center gap-2.5">
        <CheckCircle2 className="h-6 w-6 text-[var(--color-success-text)]" aria-hidden="true" />
        <div>
          <CardTitle>{outcome.membership ? "Member enrolled" : "Member created"}</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">
            <strong className="text-[var(--color-text-primary)]">{outcome.displayName}</strong>
            {outcome.memberCode ? <span className="tabular-nums"> · {outcome.memberCode}</span> : null}
          </p>
        </div>
      </div>

      {outcome.paymentError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-warning)]/50 bg-[var(--color-warning-bg)] p-3.5 text-sm text-[var(--color-warning-text)]"
        >
          <p className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>The member and invoice are saved, but the payment was not recorded: {outcome.paymentError}</span>
          </p>
          <Button asChild size="sm">
            <Link href={joinHref("payment", ids)}>Collect payment</Link>
          </Button>
        </div>
      ) : null}

      {outcome.membership && invoice ? (
        <dl className="grid gap-x-6 text-sm sm:grid-cols-2">
          <SummaryRow
            term="Membership"
            value={`${formatDate(outcome.membership.startDate)} – ${formatDate(outcome.membership.endDate)}`}
          />
          <SummaryRow term="Invoice" value={`${invoice.number} · ${money(invoice.totalMinor)}`} />
          <SummaryRow term="Paid now" value={money(outcome.paidMinor)} />
          <SummaryRow term="Still due" value={money(dueMinor)} />
        </dl>
      ) : (
        <p className="text-sm text-[var(--color-text-secondary)]">The profile is saved without a plan.</p>
      )}

      <div>
        <h3 className="mb-2 text-sm font-semibold">Next actions</h3>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href={profileHref}>Open member profile</Link>
          </Button>
          {outcome.membership ? (
            <>
              <Button asChild variant="secondary">
                <Link href={joinHref("invoice", ids)}>Invoice and receipt</Link>
              </Button>
              <Button asChild variant="secondary">
                <Link href={joinHref("message", ids)}>Send welcome message</Link>
              </Button>
            </>
          ) : (
            <Button asChild variant="secondary">
              <Link href={`/members/new?memberId=${encodeURIComponent(outcome.memberId)}`}>Enroll in a plan</Link>
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onRestart}>
            Add another member
          </Button>
        </div>
      </div>
    </Card>
  );
}

function AddMemberContent() {
  const router = useRouter();
  const search = useSearchParams();
  const [restarts, setRestarts] = useState(0);
  const memberId = search.get("memberId") ?? "";
  const leadId = search.get("leadId") ?? "";
  const kind = search.get("kind") === "lead" ? "lead" : "member";
  return (
    <AddMemberFlow
      key={`${memberId}|${leadId}|${kind}|${restarts}`}
      existingMemberId={memberId}
      leadId={leadId}
      initialKind={kind}
      onRestart={() => {
        setRestarts((n) => n + 1);
        router.push("/members/new");
      }}
    />
  );
}

/**
 * /members/new: Add member, the one way to add or enroll a member (Member details → Membership → Payment → Review
 * → Complete). `?memberId=` enrolls an existing member (from the profile, a converted lead or re-enrollment) and
 * starts at Membership; `?kind=lead` opens the details form on Lead.
 */
export default function AddMemberScreen() {
  return (
    <Suspense fallback={<JoinLoading label="Loading..." />}>
      <AddMemberContent />
    </Suspense>
  );
}
