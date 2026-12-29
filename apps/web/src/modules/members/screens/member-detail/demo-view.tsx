"use client";

// Demo-mode member profile: the same layout and shared pieces as the server view, backed by the demo store.
import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { callOffFreeze, setAutoRenew, setMemberStatus, updateMember } from "@/demo/demo-desk";
import { useDemoStore } from "@/demo/demo-store";
import { detailsFromDraft, draftOfDetails } from "@/shared/lib/person-details";
import { formatMoneyMinor } from "@/shared/lib/format";
import { MemberStatusBadge } from "../../components/member-status-badge";
import {
  BookingsCard,
  CancelMembershipAction,
  CancelMembershipDialog,
  CheckInsCard,
  FeedbackNotice,
  FreezeForm,
  MemberAtAGlance,
  MemberPaymentPanel,
  MembershipHeading,
  TrainerCard,
  type Feedback,
} from "./shared";
import { memberSubtitle } from "../../lib/contact-details";
import { ProfileCard } from "./edit-profile-card";
import { AutoRenewStatus, AutoRenewSwitch, LeftGymControls, PlannedFreezeNotice } from "./membership-parts";

export function DemoMemberDetailView({ id }: { id: string }) {
  const searchParams = useSearchParams();
  const enrolledParam = searchParams.get("enrolled") === "1";
  const invoiceIdParam = searchParams.get("invoiceId");
  const {
    state,
    apply,
    getDerivedMemberStatus,
    getMemberActiveMembership,
    getMemberOutstandingMinor,
    getMemberUnallocatedMinor,
    getInvoiceOutstandingMinor,
    getCurrentTrainerForMember,
    freezeMembership,
    resumeMembership,
    cancelMembership,
    renewMembership,
    assignTrainer,
    recordPayment,
  } = useDemoStore();

  const member = state.members.find((m) => m.id === id);
  const editMode = useEditMode();
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [renewPlanVersionId, setRenewPlanVersionId] = useState(state.plans[0]?.currentVersionId ?? "");
  const [payOpen, setPayOpen] = useState(false);
  const can = useCan();
  const [payPrefillMinor, setPayPrefillMinor] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  if (!member) {
    return (
      <div className="space-y-6">
        <PageHeader title="Member not found" backHref="/members" />
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No member record exists for ID {id}.</p>
        </Card>
      </div>
    );
  }

  const isDesk = can("members.update");
  const currency = state.branch.currency;
  const derivedStatus = getDerivedMemberStatus(member.id);
  const currentMs = getMemberActiveMembership(member.id);
  const plan = currentMs ? state.plans.find((p) => p.versions.some((v) => v.id === currentMs.planVersionId)) : null;
  const membership = currentMs ? { ...currentMs, planName: plan?.name ?? null } : null;
  const live = currentMs && currentMs.status !== "expired";
  const running = live && (currentMs.status !== "active" || currentMs.endDate >= state.todayGymDay);
  const anonymized = member.status === "anonymized";
  const editing = isDesk && !anonymized && editMode.on;
  const plannedFreeze =
    currentMs?.status === "active"
      ? state.freezes.find((f) => f.membershipId === currentMs.id && f.status === "scheduled")
      : undefined;
  const outstanding = getMemberOutstandingMinor(member.id);
  const currentTrainer = getCurrentTrainerForMember(member.id);
  const memberCheckIns = state.attendance.filter((a) => a.memberId === member.id).slice(0, 10);
  const memberBookings = state.bookings
    .filter((b) => b.memberId === member.id && b.status !== "cancelled")
    .map((b) => ({ ...b, className: state.classes.find((c) => c.id === b.classId)?.name ?? b.classId }));
  const trainerName = (trainerId: string) => state.trainers.find((t) => t.id === trainerId)?.name ?? trainerId;
  const planOptions = state.plans
    .filter((p) => p.active)
    .map((p) => {
      const v = p.versions.find((ver) => ver.id === p.currentVersionId);
      return { id: p.currentVersionId, label: `${p.name} (${v ? formatMoneyMinor(v.priceMinor, v.currency) : ""})` };
    });
  const result = (ok: boolean, success: string, error: string | undefined, fallback: string): Feedback =>
    ok ? { tone: "success", text: success } : { tone: "error", text: error ?? fallback };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${member.firstName} ${member.lastName}`}
        subtitle={memberSubtitle(member, can("members.read_all"))}
        breadcrumbs={[{ label: "Members", href: "/members" }, { label: `${member.firstName} ${member.lastName}` }]}
        status={<MemberStatusBadge status={derivedStatus} />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isDesk && !anonymized ? <EditModeSwitch mode={editMode} /> : null}
            <Button asChild variant="secondary">
              <Link href={`/members/history?id=${member.id}`}>History</Link>
            </Button>
          </div>
        }
      />

      <MemberAtAGlance
        membership={membership}
        today={state.todayGymDay}
        outstandingMinor={can("payments.read") ? outstanding : null}
        unallocatedMinor={getMemberUnallocatedMinor(member.id)}
        currency={currency}
        lastVisit={memberCheckIns[0]?.gymDay ?? null}
        visitCount={memberCheckIns.length}
        trainerName={currentTrainer?.name ?? null}
      />

      <FeedbackNotice feedback={feedback} />

      {isDesk ? (
        <MemberPaymentPanel
          outstandingMinor={outstanding}
          currency={currency}
          memberCode={member.memberCode}
          enrolled={enrolledParam}
          open={payOpen}
          onOpenChange={(open) => {
            setPayOpen(open);
            if (!open) setPayPrefillMinor(null);
          }}
          prefillMinor={payPrefillMinor}
          invoices={state.invoices
            .filter((i) => i.memberId === member.id && i.status !== "void" && getInvoiceOutstandingMinor(i.id) > 0)
            .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
            .map((i) => ({ id: i.id, number: i.number, outstandingMinor: getInvoiceOutstandingMinor(i.id) }))}
          onRecord={({ amountMinor, method, externalReference }) => {
            // The store allocates oldest-due first, so the first open invoice is the one this payment pays.
            const firstOpen = state.invoices
              .filter((i) => i.memberId === member.id && i.status !== "void" && getInvoiceOutstandingMinor(i.id) > 0)
              .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
            const res = recordPayment({ memberId: member.id, amountMinor, method, externalReference });
            if (!res.ok || !res.data) return res.error ?? "Payment failed.";
            setFeedback(null);
            return {
              paymentId: res.data.id,
              amountMinor: res.data.amountMinor,
              currency: res.data.currency,
              method: res.data.method,
              invoiceId: firstOpen?.id ?? invoiceIdParam,
              unallocatedMinor: Math.max(0, res.data.amountMinor - outstanding),
            };
          }}
        />
      ) : null}

      {isDesk && !anonymized ? (
        <ProfileCard
          mode={editMode}
          profile={{ ...member, details: detailsFromDraft(draftOfDetails(member.details)) }}
          today={state.todayGymDay}
          canShareNumber={false}
          busy={false}
          onSave={(values) => {
            const res = apply((s) => updateMember(s, member.id, values));
            setFeedback(result(res.ok, "Member profile updated.", res.error, "Update failed."));
            if (res.ok) editMode.finish();
          }}
        />
      ) : null}

      <div className="grid gap-6 @3xl:grid-cols-3">
        <Card id="membership" className="space-y-4 @3xl:col-span-2">
          <MembershipHeading membership={membership} />

          {isDesk ? (
            <div className="flex flex-wrap gap-2">
              {currentMs?.status === "active" && !plannedFreeze ? (
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen((v) => !v)}>
                  {freezeOpen ? "Close freeze" : "Freeze"}
                </Button>
              ) : null}
              {currentMs?.status === "frozen" ? (
                <Button
                  type="button"
                  onClick={() => {
                    const res = resumeMembership(currentMs.id);
                    setFeedback(result(res.ok, "Membership resumed.", res.error, "Resume failed."));
                  }}
                >
                  Resume now
                </Button>
              ) : null}
              {!currentMs ? (
                <Button asChild>
                  <Link href={`/members/new?memberId=${encodeURIComponent(member.id)}`}>Enroll in plan</Link>
                </Button>
              ) : null}
            </div>
          ) : null}

          {!currentMs ? <p className="text-sm text-[var(--color-text-secondary)]">No membership on record.</p> : null}

          {currentMs && plannedFreeze ? (
            <PlannedFreezeNotice
              freeze={plannedFreeze}
              onCallOff={
                isDesk
                  ? () => {
                      const res = apply((s) => callOffFreeze(s, currentMs.id));
                      setFeedback(
                        result(res.ok, "Planned freeze called off.", res.error, "The freeze was not changed."),
                      );
                    }
                  : undefined
              }
            />
          ) : null}

          {freezeOpen && currentMs ? (
            <FreezeForm
              today={state.todayGymDay}
              busy={false}
              onCancel={() => setFreezeOpen(false)}
              onSubmit={(values) => {
                const res = freezeMembership({ membershipId: currentMs.id, ...values });
                const saved = values.startDate > state.todayGymDay ? "Freeze planned." : "Membership frozen.";
                setFeedback(result(res.ok, saved, res.error, "Freeze rejected."));
                if (res.ok) setFreezeOpen(false);
              }}
            />
          ) : null}

          {isDesk && currentMs && (currentMs.status === "active" || currentMs.status === "expired") ? (
            <div id="renew" className="space-y-2 border-t border-[var(--color-border)] pt-3">
              <p className="text-xs font-semibold text-[var(--color-text-secondary)] uppercase">Renew</p>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Renewal plan"
                  value={renewPlanVersionId}
                  onChange={(e) => setRenewPlanVersionId(e.target.value)}
                  className="field max-w-full min-w-0 flex-1"
                >
                  {planOptions.length === 0 ? <option value="">No active plans</option> : null}
                  {planOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  disabled={!renewPlanVersionId}
                  onClick={() => {
                    const res = renewMembership({ membershipId: currentMs.id, planVersionId: renewPlanVersionId });
                    if (!res.ok || !res.data) {
                      setFeedback({ tone: "error", text: res.error ?? "Renewal blocked." });
                      return;
                    }
                    // Renewal raises an open invoice: open the payment form on its amount so the desk collects in one go.
                    if (res.data.invoice.totalMinor > 0) {
                      setPayPrefillMinor(res.data.invoice.totalMinor);
                      setPayOpen(true);
                      setFeedback({
                        tone: "success",
                        text: `Renewed. Invoice ${res.data.invoice.number} is open: collect payment above, or later from Billing.`,
                      });
                      return;
                    }
                    setFeedback({ tone: "success", text: `Renewed. Invoice ${res.data.invoice.number} raised.` });
                  }}
                >
                  Renew membership
                </Button>
              </div>
            </div>
          ) : null}

          {isDesk && currentMs && (currentMs.status === "active" || currentMs.status === "frozen") ? (
            editing ? (
              <div className="border-t border-[var(--color-border)] pt-3">
                <AutoRenewSwitch
                  on={Boolean(currentMs.autoRenew)}
                  onChange={(on) => {
                    apply((s) => setAutoRenew(s, currentMs.id, on));
                    setFeedback({ tone: "success", text: `Auto-renew is ${on ? "on" : "off"} for this membership.` });
                  }}
                />
              </div>
            ) : (
              <AutoRenewStatus on={Boolean(currentMs.autoRenew)} />
            )
          ) : null}

          {editing && can("members.suspend") && !running ? (
            <LeftGymControls
              left={member.status === "inactive"}
              onChange={(status) => {
                const res = apply((s) => setMemberStatus(s, member.id, status));
                const saved = status === "inactive" ? "Marked as left the gym." : "Member brought back.";
                setFeedback(result(res.ok, saved, res.error, "The status was not changed."));
              }}
            />
          ) : null}

          {editing && can("memberships.change") && currentMs && live ? (
            <CancelMembershipAction onClick={() => setCancelConfirmOpen(true)} />
          ) : null}
        </Card>

        <TrainerCard
          currentName={currentTrainer?.name ?? null}
          options={state.trainers.filter((t) => t.status === "active")}
          history={state.trainerAssignments
            .filter((a) => a.memberId === member.id)
            .map((a) => ({
              id: a.id,
              name: trainerName(a.trainerId),
              assignedFrom: a.assignedFrom,
              assignedTo: a.assignedTo,
            }))}
          canAssign={editing}
          busy={false}
          onAssign={(trainerId) => {
            const res = assignTrainer(member.id, trainerId);
            setFeedback(result(res.ok, "Trainer assigned.", res.error, "Assignment failed."));
          }}
        />
      </div>

      <div className="grid gap-6 @3xl:grid-cols-2">
        <CheckInsCard items={memberCheckIns} />
        <BookingsCard items={memberBookings} />
      </div>

      {currentMs && cancelConfirmOpen ? (
        <CancelMembershipDialog
          memberName={`${member.firstName} ${member.lastName}`}
          onClose={() => setCancelConfirmOpen(false)}
          onConfirm={(reason) => {
            const res = cancelMembership(currentMs.id, reason);
            setCancelConfirmOpen(false);
            setFeedback(
              result(res.ok, "Membership cancelled (no automatic refund).", res.error, "Cancellation failed."),
            );
          }}
        />
      ) : null}
    </div>
  );
}
