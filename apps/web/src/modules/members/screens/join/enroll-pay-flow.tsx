"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { FlowStepper } from "@/shared/ui/flow-stepper";
import { PageHeader } from "@/shared/layout/page-header";
import { MEMBERS_MENU, SecondaryLayout } from "@/shared/navigation";
import { CollectPaymentForm } from "@/modules/billing";
import { getLead, useLead } from "@/modules/leads";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { useSession, type ApiFetch } from "@/shared/auth/session-context";
import { enrollWorkspaceUrl, getMember, type EnrollWorkspace } from "../../api/members";
import { addDaysIso, formatMoneyMinor } from "@/shared/lib/format";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { JoinLoading, useJoinMember } from "./join-flow";
import { BranchChecks, EnrollSummary } from "./enroll-pay-side";
import { collectOnServer, saveInDemo, saveOnServer, type Outcome, type SavePerson } from "./enroll-pay-save";
import { useEnrollCatalog } from "./use-enroll-catalog";
import { rememberPlan, useLastPlan } from "./use-last-plan";
import { PersonStep } from "./steps/person-step";
import { PlanStep } from "./steps/plan-step";
import { PaymentStep } from "./steps/payment-step";
import { DoneStep } from "./steps/done-step";
import {
  EMPTY_MEMBER,
  EMPTY_PAYMENT,
  ENROLL_STEPS,
  amountDueMinor,
  amountNowMinor,
  invoiceTotalMinor,
  memberProblem,
  nextStep,
  paymentProblem,
  planProblem,
  previousStep,
  type EnrollStepId,
  type MemberDraft,
  type PaymentDraft,
  type PersonKind,
  type PlanDraft,
} from "./enroll-pay-model";

const TITLE = "Enroll and pay";
const EMPTY_PLAN: PlanDraft = {
  planVersionId: "",
  startDate: "",
  trainerId: "",
  discountMinor: 0,
  discountReason: "",
};

function EnrollPayFlow({
  startMemberId,
  startLeadId,
  onRestart,
}: {
  startMemberId: string;
  startLeadId: string;
  onRestart: () => void;
}) {
  const router = useRouter();
  const demo = isDemoMode();
  const { apiFetch, user, branchId } = useSession();
  const demoStore = useDemoStore();
  const planBranch = demo ? demoStore.state.branch.id : (branchId ?? "");
  const lastPlanId = useLastPlan(planBranch);
  const role = demo ? demoStore.state.activeRole : (user?.role ?? null);
  // WF-22: only Owner and Manager may discount; the server enforces it too.
  const canDiscount = role === "owner" || role === "manager";
  const firstLeadId = startMemberId ? "" : startLeadId;
  const screen = useScreenRead<EnrollWorkspace>(
    enrollWorkspaceUrl({ memberId: startMemberId, leadId: demo ? "" : firstLeadId }),
  );
  const catalog = useEnrollCatalog(screen);
  const onlineReady = useBranchProfile().onlinePayments;

  const [kind, setKind] = useState<PersonKind>(startMemberId ? "existing" : startLeadId && !demo ? "lead" : "search");
  const [details, setDetails] = useState<MemberDraft>(EMPTY_MEMBER);
  const [memberId, setMemberId] = useState(startMemberId);
  const readMember = (api: ApiFetch) => getMember(api, memberId);
  const member = useJoinMember(memberId, memberId === startMemberId ? screen.feed("member", readMember) : readMember);
  const [leadId, setLeadId] = useState(firstLeadId);
  const readLead = (api: ApiFetch) => getLead(api, leadId);
  const lead = useLead(leadId, leadId === firstLeadId ? screen.feed("lead", readLead) : readLead);
  const [leadEmail, setLeadEmail] = useState("");
  const [linkConfirmed, setLinkConfirmed] = useState(false);

  const firstStep: EnrollStepId = startMemberId ? "plan" : "person";
  const [step, setStep] = useState<EnrollStepId>(firstStep);
  const [planDraft, setPlanDraft] = useState<PlanDraft>(EMPTY_PLAN);
  const [payment, setPayment] = useState<PaymentDraft>(EMPTY_PAYMENT);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmLater, setConfirmLater] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const chosenLead = kind === "lead" ? lead.lead : null;
  const chosenMember = kind === "existing" ? member.member : null;
  const displayName =
    kind === "new"
      ? `${details.firstName.trim()} ${details.lastName.trim()}`.trim()
      : chosenLead
        ? `${chosenLead.firstName} ${chosenLead.lastName}`.trim()
        : (chosenMember?.displayName ?? "");

  const draft: PlanDraft = {
    ...planDraft,
    planVersionId:
      planDraft.planVersionId ||
      (catalog.plans.find((p) => p.versionId === lastPlanId) ?? catalog.plans[0])?.versionId ||
      "",
    startDate: planDraft.startDate || catalog.gymDay,
    discountMinor: canDiscount ? planDraft.discountMinor : 0,
  };
  const plan = catalog.plans.find((p) => p.versionId === draft.planVersionId) ?? null;
  const endDate = plan && draft.startDate ? addDaysIso(draft.startDate, plan.durationDays - 1) : "";
  const currency = plan?.currency ?? chosenMember?.currency ?? catalog.currency;
  const totalMinor = invoiceTotalMinor(plan, draft.discountMinor);
  const money = (minor: number) => formatMoneyMinor(minor, currency);

  const typed = Object.values(details).some((value) => (typeof value === "string" ? value.trim() !== "" : value));
  const unsaved =
    !outcome &&
    (step !== firstStep || typed || memberId !== startMemberId || leadId !== firstLeadId || leadEmail !== "");

  // Nothing is saved before a Save button, so leaving the page loses the draft: the browser asks first.
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const exitHref = startLeadId
    ? `/leads/view?id=${encodeURIComponent(startLeadId)}`
    : startMemberId
      ? `/members/view?id=${encodeURIComponent(startMemberId)}`
      : "/members";

  /** Any change clears the last message, so it never outlives what it was about. */
  const edit =
    <T,>(apply: (value: T) => void) =>
    (value: T) => {
      setProblem(null);
      apply(value);
    };
  const goTo = (to: EnrollStepId) => {
    setProblem(null);
    setConfirmCancel(false);
    setStep(to);
  };
  const back = () => {
    const to = previousStep(step);
    if (to) goTo(to);
  };
  const cancel = () => {
    if (unsaved) setConfirmCancel(true);
    else router.push(exitHref);
  };

  /** The chosen person, or what is missing. */
  const readPerson = (): { person: SavePerson } | { problem: string } => {
    if (kind === "search") return { problem: "Search for the person, or add a new member." };
    if (kind === "new") {
      const missing = memberProblem(details, catalog.gymDay);
      return missing ? { problem: missing } : { person: { kind, details } };
    }
    if (kind === "existing") {
      if (!memberId) return { problem: "Choose the member." };
      if (!chosenMember) return { problem: member.error ?? "The member is still loading." };
      return { person: { kind, memberId, memberCode: chosenMember.memberCode } };
    }
    if (!leadId) return { problem: "Choose the lead." };
    if (!chosenLead) return { problem: lead.error ?? "The lead is still loading." };
    const match = chosenLead.matchingExistingMembers[0] ?? null;
    if (!chosenLead.convertedMemberId) {
      if (match && !linkConfirmed) return { problem: "Confirm that the lead is this existing member." };
      if (!match && !chosenLead.email && !leadEmail.trim()) return { problem: "Add the member's email." };
    }
    return { person: { kind, leadId, email: leadEmail, confirmExistingMemberId: match?.id ?? null } };
  };

  const checkPerson = (): SavePerson | null => {
    const read = readPerson();
    if ("person" in read) return read.person;
    setProblem(read.problem);
    return null;
  };

  /** Checks a step and shows what is wrong; true when it may continue. */
  const passes = (found: string | null) => {
    setProblem(found);
    return found === null;
  };

  /** The one place anything is saved: with or without a plan, and with what is paid now. */
  const save = async (withPlan: boolean, payNow: boolean) => {
    const person = checkPerson();
    if (!person || busy) return;
    setProblem(null);
    setBusy(true);
    const { method } = payment;
    // An online payment is made on the invoice, so the enrollment is saved first and the QR code follows.
    const payOnline = payNow && payment.choice !== "later" && method === "razorpay";
    const request = {
      person,
      displayName,
      plan:
        withPlan && plan
          ? {
              versionId: plan.versionId,
              startDate: draft.startDate,
              trainerId: draft.trainerId,
              discountMinor: draft.discountMinor,
              discountReason: draft.discountReason,
            }
          : null,
      payment:
        payNow && !payOnline && method !== "manual"
          ? { amountMinor: amountNowMinor(payment, totalMinor), method, reference: payment.reference }
          : null,
    };
    const result = isDemoMode() ? saveInDemo(demoStore, request) : await saveOnServer(apiFetch, request);
    setBusy(false);
    setConfirmLater(false);
    if (!result.ok) {
      setProblem(result.error);
      return;
    }
    if (request.plan) rememberPlan(planBranch, request.plan.versionId);
    setOutcome(result.outcome);
    setConfirmCancel(false);
    if (!payOnline || !result.outcome.invoice || result.outcome.invoice.totalMinor <= 0) setStep("done");
  };

  /** Leaves the open payment for Done, with what was paid, if anything. */
  const finish = (change: Partial<Outcome>) => {
    setOutcome((current) => (current ? { ...current, ...change } : current));
    setStep("done");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={TITLE}
        subtitle="Add the member, choose a plan and take the payment."
        breadcrumbs={[
          { label: "Members", href: "/members" },
          ...(startLeadId
            ? [{ label: displayName ? `Lead: ${displayName}` : "Lead", href: exitHref }]
            : startMemberId && chosenMember
              ? [{ label: chosenMember.displayName, href: exitHref }]
              : []),
          { label: TITLE },
        ]}
      />
      <SecondaryLayout menu={MEMBERS_MENU} basePath="/members" focused>
        <div className="space-y-5">
          <FlowStepper
            steps={ENROLL_STEPS}
            current={step}
            label={`${TITLE} steps`}
            onSelect={outcome || busy ? undefined : (id) => goTo(id as EnrollStepId)}
          />

          {confirmCancel ? (
            <div
              role="alertdialog"
              aria-labelledby="enroll-cancel-title"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm"
            >
              <p id="enroll-cancel-title" className="text-[var(--color-warning-text)]">
                <strong>Leave without saving?</strong> Nothing has been saved yet.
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

          {step === "person" ? (
            <PersonStep
              today={catalog.gymDay}
              kind={kind}
              onKindChange={edit(setKind)}
              details={details}
              onDetailsChange={edit((patch) => setDetails((current) => ({ ...current, ...patch })))}
              canShareDuplicatePhone={!demo && role === "owner"}
              memberId={memberId}
              onMemberChange={edit(setMemberId)}
              member={{ value: chosenMember, loading: member.loading, error: member.error }}
              leadId={leadId}
              onLeadChange={edit((id) => {
                setLeadId(id);
                setLeadEmail("");
                setLinkConfirmed(false);
              })}
              lead={{ value: chosenLead, loading: lead.loading, error: lead.error }}
              leadEmail={leadEmail}
              onLeadEmailChange={edit(setLeadEmail)}
              linkConfirmed={linkConfirmed}
              onLinkConfirmedChange={edit(setLinkConfirmed)}
              problem={problem}
              busy={busy}
              onNext={() => {
                if (checkPerson()) goTo(nextStep("person"));
              }}
              onSaveOnly={() => void save(false, false)}
              onCancel={cancel}
              aside={
                <>
                  <BranchChecks
                    planCount={catalog.loaded && !catalog.failed ? catalog.plans.length : null}
                    onlineReady={onlineReady}
                  />
                  <EnrollSummary
                    name={displayName}
                    plan={null}
                    draft={draft}
                    endDate=""
                    totalMinor={0}
                    currency={currency}
                    paying={null}
                  />
                </>
              }
            />
          ) : null}

          {step === "payment" && outcome?.invoice ? (
            <>
              <p role="status" className="text-sm text-[var(--color-text-secondary)]">
                <strong className="text-[var(--color-text-primary)]">{outcome.displayName} is enrolled.</strong> Invoice{" "}
                {outcome.invoice.number} is saved; now take the payment.
              </p>
              <CollectPaymentForm
                idPrefix="enroll-pay"
                title={`Pay ${outcome.invoice.number}`}
                qrNote={outcome.invoice.number}
                currency={outcome.invoice.currency}
                outstandingMinor={amountNowMinor(payment, outcome.invoice.totalMinor)}
                online={{
                  invoices: [
                    {
                      id: outcome.invoice.id,
                      number: outcome.invoice.number,
                      outstandingMinor: outcome.invoice.totalMinor,
                    },
                  ],
                  startNow: true,
                  onPaid: (paid) => finish({ paymentId: paid.paymentId ?? "", paidMinor: paid.amountMinor }),
                }}
                cancelLabel="Finish, pay later"
                onCancel={(linkOpen) => finish({ linkOpen })}
                onSubmit={async (values) => {
                  const saved = demo
                    ? demoStore.recordPayment({ memberId: outcome.memberId, ...values })
                    : await collectOnServer(apiFetch, outcome, values);
                  if ("ok" in saved) {
                    if (!saved.ok || !saved.data) return saved.error ?? "The payment was not recorded.";
                    finish({ paymentId: saved.data.id, paidMinor: values.amountMinor });
                    return null;
                  }
                  if ("error" in saved) return saved.error;
                  finish({ paymentId: saved.paymentId, paidMinor: values.amountMinor });
                  return null;
                }}
              />
            </>
          ) : (step === "plan" || step === "payment") && !catalog.loaded ? (
            <JoinLoading label="Loading plans..." />
          ) : step === "plan" || step === "payment" ? (
            <div className="grid items-start gap-6 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="@container min-w-0">
                {step === "plan" ? (
                  <PlanStep
                    plans={catalog.plans}
                    plansFailed={catalog.failed}
                    trainers={catalog.trainers}
                    plan={plan}
                    draft={draft}
                    onChange={edit((patch) => setPlanDraft((current) => ({ ...current, ...patch })))}
                    endDate={endDate}
                    currency={currency}
                    canDiscount={canDiscount}
                    duesMinor={chosenMember?.outstandingMinor ?? 0}
                    problem={problem}
                    busy={busy}
                    onNext={() => {
                      if (passes(planProblem(draft, plan))) goTo(nextStep("plan"));
                    }}
                    onSaveLater={() => {
                      if (checkPerson() && passes(planProblem(draft, plan))) setConfirmLater(true);
                    }}
                    onBack={back}
                    onCancel={cancel}
                  />
                ) : (
                  <PaymentStep
                    draft={payment}
                    onChange={edit((patch) => setPayment((current) => ({ ...current, ...patch })))}
                    totalMinor={totalMinor}
                    currency={currency}
                    planName={plan?.planName ?? null}
                    onlineReady={onlineReady}
                    problem={problem}
                    busy={busy}
                    onSave={() => {
                      if (passes(paymentProblem(payment, totalMinor, onlineReady))) void save(true, true);
                    }}
                    onBack={back}
                    onCancel={cancel}
                  />
                )}
              </div>
              {plan ? (
                <EnrollSummary
                  name={displayName}
                  plan={plan}
                  draft={draft}
                  endDate={endDate}
                  totalMinor={totalMinor}
                  currency={currency}
                  paying={
                    step === "payment"
                      ? {
                          nowMinor: amountNowMinor(payment, totalMinor),
                          dueMinor: amountDueMinor(payment, totalMinor),
                        }
                      : null
                  }
                />
              ) : null}
            </div>
          ) : null}

          {step === "done" && outcome ? (
            <DoneStep outcome={outcome} leadId={kind === "lead" ? leadId : startLeadId} onRestart={onRestart} />
          ) : null}

          <ConfirmDialog
            open={confirmLater}
            onOpenChange={setConfirmLater}
            title="Save without taking payment?"
            description={`${displayName} will be enrolled on ${plan?.planName ?? "the plan"}.`}
            consequence={`${money(totalMinor)} stays due. Collect it any time from Member accounts.`}
            confirmLabel="Save, pay later"
            destructive={false}
            onConfirm={() => save(true, false)}
          />
        </div>
      </SecondaryLayout>
    </div>
  );
}

function EnrollPayContent() {
  const router = useRouter();
  const search = useSearchParams();
  const [restarts, setRestarts] = useState(0);
  const memberId = search.get("memberId") ?? "";
  const leadId = search.get("leadId") ?? "";
  // Adding a lead used to be a mode of this form; it now has its own page.
  const wantsLeadForm = search.get("kind") === "lead" && !memberId && !leadId;
  useEffect(() => {
    if (wantsLeadForm) router.replace("/leads/new");
  }, [router, wantsLeadForm]);
  if (wantsLeadForm) return <JoinLoading label="Opening New enquiry..." />;
  return (
    <EnrollPayFlow
      key={`${memberId}|${leadId}|${restarts}`}
      startMemberId={memberId}
      startLeadId={leadId}
      onRestart={() => {
        setRestarts((n) => n + 1);
        router.push("/members/new");
      }}
    />
  );
}

/**
 * /members/new: Enroll and pay, the one way to add or enroll a member (Member → Plan → Payment → Done).
 * `?memberId=` starts at Plan with that member (from the profile or re-enrollment); `?leadId=` starts with that lead.
 */
export default function EnrollPayScreen() {
  return (
    <Suspense fallback={<JoinLoading label="Loading..." />}>
      <EnrollPayContent />
    </Suspense>
  );
}
