"use client";

// Server-mode member profile. Laid out like the other detail pages: header, an at-a-glance row, then cards that
// each do one job (membership, trainer, history), with the owner's delete/anonymise in a separate danger zone.
import { useCan } from "@/shared/auth/access";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { isWaiting, waitingText } from "@/shared/api/approvals";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { listInvoices, minorFromAmountInput, recordPayment, type PayableInvoice } from "@/modules/billing";
import { cancelMembership, freezeMembership, renewMembership, resumeMembership } from "@/modules/memberships";
import type { DerivedMemberStatus } from "@/demo/types";
import type { PersonDetails } from "@/shared/lib/person-details";
import { formatMoneyMinor } from "@/shared/lib/format";
import { majorAmountRule } from "@/shared/lib/money";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { dayInZone } from "@/shared/lib/zoned-time";
import { ApiProblemError, useSession, type ApiFetch } from "@/shared/auth/session-context";
import {
  assignMemberTrainer,
  getMemberWorkspace,
  memberExportUrl,
  transferMember,
  updateMember,
  updateMessagingConsent,
} from "../../api/members";
import type { MemberSuspension } from "../../api/standing";
import { MemberStatusBadge } from "../../components/member-status-badge";
import { MembershipControls, SuspensionControls } from "./standing-controls";
import { ProfileCard } from "./edit-profile-card";
import { DangerZoneCard } from "./danger-zone-card";
import {
  BiometricCard,
  ConsentCard,
  type MemberBioDevice,
  type MemberBioMapping,
  type MessagingConsent,
} from "./server-side-cards";
import { currentMembership } from "./member-detail-model";
import { AutoRenewStatus, LeftGymControls, PlannedFreezeNotice } from "./membership-parts";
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
import { TransferMemberControls } from "./transfer-member";
import { memberSubtitle } from "../../lib/contact-details";
import { LoadingCard } from "@/shared/ui/loading-card";
import { Notice } from "@/shared/ui/notice";

interface ServerMemberProfile {
  id: string;
  memberCode: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  /** Null while the database can't store them yet. */
  details: PersonDetails | null;
  allowDuplicatePhone?: boolean;
  duplicatePhoneReason?: string | null;
  status: string;
  accessStatus: DerivedMemberStatus;
  outstandingMinor?: number | null;
  unallocatedMinor?: number | null;
  currency: string;
  version: number;
  memberships: {
    id: string;
    status: string;
    startDate: string;
    endDate: string;
    planName?: string;
    versionNo?: number;
    autoRenew: boolean;
    freeze: { status: string; startDate: string; plannedResumeDate: string } | null;
  }[];
  trainerHistory: {
    id: string;
    trainerId: string;
    trainerName?: string | null;
    assignedFrom: string;
    assignedTo: string | null;
  }[];
  recentAttendance: { id: string; checkedInAt: string; gymDay: string; source: string }[];
  upcomingBookings: { id: string; classId: string; className: string; startsAt: string; status: string }[];
  suspensions: MemberSuspension[] | null;
  messagingConsent: MessagingConsent;
}

interface ServerPlanOption {
  id: string;
  name: string;
  active: boolean;
  versions: { id: string; versionNo: number; priceMinor: number; currency: string }[];
}

interface ServerTrainerOption {
  id: string;
  name: string;
  status: string;
}

interface MemberWorkspaceResponse {
  member: ServerMemberProfile;
  trainers: { items: ServerTrainerOption[] } | null;
  plans: { items: ServerPlanOption[] } | null;
  biometrics: { connector: { enabled: boolean } | null; devices: MemberBioDevice[] } | null;
  biometricMappings: { items: MemberBioMapping[] } | null;
}

/** The page's one read, narrowed to the shape this view renders (the member is always present on success). */
async function loadWorkspace(apiFetch: ApiFetch, id: string): Promise<MemberWorkspaceResponse> {
  return (await getMemberWorkspace(apiFetch, id)) as MemberWorkspaceResponse;
}

const problemText = (err: unknown, fallback: string) => (err instanceof ApiProblemError ? err.message : fallback);

export function ServerMemberDetailView({ id }: { id: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const enrolledParam = searchParams.get("enrolled") === "1";
  const invoiceIdParam = searchParams.get("invoiceId");
  const { branchId, authenticated, apiFetch } = useSession();
  const today = dayInZone(new Date(), useBranchTimeZone());
  const [profile, setProfile] = useState<ServerMemberProfile | null>(null);
  const [plans, setPlans] = useState<ServerPlanOption[]>([]);
  const [trainers, setTrainers] = useState<ServerTrainerOption[]>([]);
  const [renewPlanVersionId, setRenewPlanVersionId] = useState("");
  const [renewDiscountMajor, setRenewDiscountMajor] = useState("");
  const [renewDiscountReason, setRenewDiscountReason] = useState("");
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [bioEnabled, setBioEnabled] = useState(false);
  const [bioDevices, setBioDevices] = useState<MemberBioDevice[]>([]);
  const [bioMappings, setBioMappings] = useState<MemberBioMapping[]>([]);
  const [consent, setConsent] = useState<MessagingConsent | null>(null);
  const editMode = useEditMode();
  const [busyAction, setBusyAction] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [openInvoices, setOpenInvoices] = useState<PayableInvoice[] | null>(null);
  const [payPrefillMinor, setPayPrefillMinor] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const can = useCan();
  const isDesk = can("members.update");
  const seesDevices = can("devices.read");
  const canCollect = can("payments.collect");
  const canSell = can("memberships.sell");
  const canUpdate = can("memberships.update");

  // One request for the whole screen (GET /members/{id}?include=…). Feeds the caller's role may not read,
  // or that failed, come back null and keep their previous/empty state, as the separate calls used to.
  const applyWorkspace = useCallback(
    (ws: MemberWorkspaceResponse, refresh: boolean) => {
      setProfile(ws.member);
      if (!isDesk) return;
      setTrainers(ws.trainers?.items ?? []);
      const planItems = ws.plans?.items ?? [];
      setPlans(planItems);
      const latestVer = planItems.find((p) => p.active)?.versions.at(-1);
      if (latestVer) setRenewPlanVersionId((prev) => (refresh ? prev || latestVer.id : latestVer.id));
      setConsent(ws.member.messagingConsent);
      if (!seesDevices) return;
      setBioEnabled(Boolean(ws.biometrics?.connector?.enabled));
      setBioDevices((ws.biometrics?.devices ?? []).filter((d) => !d.revokedAt));
      setBioMappings(ws.biometricMappings?.items ?? []);
    },
    [isDesk, seesDevices],
  );

  const loadProfile = useCallback(async () => {
    try {
      applyWorkspace(await loadWorkspace(apiFetch, id), true);
    } catch (err) {
      setLoadError(problemText(err, "Failed to load member profile."));
    }
  }, [apiFetch, applyWorkspace, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void loadWorkspace(apiFetch, id)
      .then((data) => {
        if (active) applyWorkspace(data, false);
      })
      .catch((err) => {
        if (active) setLoadError(problemText(err, "Member not found."));
      });
    return () => {
      active = false;
    };
  }, [apiFetch, applyWorkspace, authenticated, branchId, id]);

  useEffect(() => {
    if (!payOpen || !canCollect) return;
    let active = true;
    listInvoices(apiFetch, { memberId: id, status: "outstanding", limit: 20 })
      .then((page) => {
        if (!active) return;
        // The invoice the desk came for first, then the oldest.
        const rank = (invoiceId: string) => (invoiceId === invoiceIdParam ? 0 : 1);
        setOpenInvoices([...page.items].sort((a, b) => rank(a.id) - rank(b.id) || a.dueDate.localeCompare(b.dueDate)));
      })
      .catch(() => {
        // Pay online then says there is no invoice; the other methods still work.
        if (active) setOpenInvoices([]);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, id, invoiceIdParam, canCollect, payOpen]);

  if (loadError) {
    return (
      <div className="space-y-6">
        <PageHeader title="Member not found" backHref="/members" />
        <Notice tone="error">{loadError}</Notice>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="space-y-6">
        <PageHeader title="Member profile" backHref="/members" />
        <LoadingCard label="member profile" stats={4} />
      </div>
    );
  }

  const currentMs = currentMembership(profile.memberships);
  const live = currentMs && currentMs.status !== "cancelled" && currentMs.status !== "expired";
  const anonymized = profile.status === "anonymized";
  // Edit mode opens everything that changes the record itself; payments, renewals and freezes never need it.
  const editing = isDesk && !anonymized && editMode.on;
  const plannedFreeze =
    currentMs?.status === "active" && currentMs.freeze?.status === "scheduled" ? currentMs.freeze : null;
  const activeTrainerEntry = profile.trainerHistory.find((a) => !a.assignedTo);
  const trainerName = (entry: { trainerId: string; trainerName?: string | null }) =>
    trainers.find((t) => t.id === entry.trainerId)?.name ?? entry.trainerName ?? entry.trainerId;
  const seesMoney = can("payments.read") && typeof profile.outstandingMinor === "number";
  const planOptions = plans
    .filter((p) => p.active && p.versions.length > 0)
    .flatMap((p) => {
      const v = p.versions.at(-1);
      return v ? [{ id: v.id, label: `${p.name} (${formatMoneyMinor(v.priceMinor, v.currency)})` }] : [];
    });
  const discountMinor = minorFromAmountInput(renewDiscountMajor, profile.currency);

  const runAction = async (fn: () => Promise<string>) => {
    if (busyAction) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      setFeedback({ tone: "success", text: await fn() });
      await loadProfile();
    } catch (err) {
      setFeedback({ tone: "error", text: problemText(err, "Action failed.") });
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${profile.firstName} ${profile.lastName}`}
        subtitle={memberSubtitle(profile, can("members.read_all"))}
        breadcrumbs={[{ label: "Members", href: "/members" }, { label: `${profile.firstName} ${profile.lastName}` }]}
        status={<MemberStatusBadge status={profile.accessStatus} />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isDesk && !anonymized ? <EditModeSwitch mode={editMode} disabled={busyAction} /> : null}
            {isDesk ? (
              <Button asChild variant="secondary">
                <Link href={`/members/history?id=${profile.id}`}>History</Link>
              </Button>
            ) : null}
            {can("members.export") ? (
              <Button asChild variant="secondary">
                <a href={memberExportUrl(profile.id)} download>
                  Export CSV
                </a>
              </Button>
            ) : null}
          </div>
        }
      />

      <MemberAtAGlance
        membership={currentMs}
        today={today}
        outstandingMinor={seesMoney ? (profile.outstandingMinor ?? 0) : null}
        unallocatedMinor={profile.unallocatedMinor ?? null}
        currency={profile.currency}
        lastVisit={profile.recentAttendance[0]?.gymDay ?? null}
        visitCount={profile.recentAttendance.length}
        trainerName={activeTrainerEntry ? trainerName(activeTrainerEntry) : null}
      />

      <FeedbackNotice feedback={feedback} />

      {canCollect && seesMoney ? (
        <MemberPaymentPanel
          outstandingMinor={profile.outstandingMinor ?? 0}
          currency={profile.currency}
          memberCode={profile.memberCode}
          enrolled={enrolledParam}
          open={payOpen}
          onOpenChange={(open) => {
            setPayOpen(open);
            if (!open) {
              setPayPrefillMinor(null);
              setOpenInvoices(null);
            }
          }}
          prefillMinor={payPrefillMinor}
          invoices={openInvoices}
          onPaidOnline={() => {
            setFeedback(null);
            void loadProfile();
          }}
          onRecord={async ({ amountMinor, method, externalReference }) => {
            try {
              const data = await recordPayment(apiFetch, {
                memberId: profile.id,
                amountMinor,
                currency: profile.currency,
                method,
                externalReference,
              });
              setFeedback(null);
              await loadProfile();
              return {
                paymentId: data.payment.id,
                amountMinor: data.payment.amountMinor,
                currency: data.payment.currency,
                method: data.payment.method,
                invoiceId: data.allocations[0]?.invoiceId ?? invoiceIdParam,
                unallocatedMinor: data.payment.unallocatedMinor,
              };
            } catch (err) {
              return problemText(err, "Payment failed.");
            }
          }}
        />
      ) : null}

      {isDesk && !anonymized ? (
        <ProfileCard
          mode={editMode}
          profile={profile}
          today={today}
          canShareNumber={can("members.duplicate_phone")}
          busy={busyAction}
          onSave={(values) =>
            void runAction(async () => {
              await updateMember(apiFetch, profile.id, profile.version, values);
              editMode.finish();
              return "Member profile updated.";
            })
          }
        />
      ) : null}

      <div className="grid gap-6 @3xl:grid-cols-3">
        <Card id="membership" className="space-y-4 @3xl:col-span-2">
          <MembershipHeading membership={currentMs} />

          {canUpdate && !anonymized ? (
            <div className="flex flex-wrap gap-2">
              {currentMs?.status === "active" && !plannedFreeze ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busyAction}
                  onClick={() => setFreezeOpen((v) => !v)}
                >
                  {freezeOpen ? "Close freeze" : "Freeze"}
                </Button>
              ) : null}
              {currentMs?.status === "frozen" ? (
                <Button
                  type="button"
                  disabled={busyAction}
                  onClick={() =>
                    void runAction(async () => {
                      await resumeMembership(apiFetch, currentMs.id);
                      return "Membership resumed.";
                    })
                  }
                >
                  Resume now
                </Button>
              ) : null}
              {!currentMs || currentMs.status === "cancelled" ? (
                <Button asChild>
                  <Link href={`/members/new?memberId=${encodeURIComponent(profile.id)}`}>
                    {currentMs ? "Start a new plan" : "Enroll in plan"}
                  </Link>
                </Button>
              ) : null}
            </div>
          ) : null}

          {!currentMs ? <p className="text-sm text-[var(--color-text-secondary)]">No membership on record.</p> : null}

          {currentMs && plannedFreeze ? (
            <PlannedFreezeNotice
              freeze={plannedFreeze}
              busy={busyAction}
              onCallOff={
                canUpdate
                  ? () =>
                      void runAction(async () => {
                        await resumeMembership(apiFetch, currentMs.id);
                        return "Planned freeze called off.";
                      })
                  : undefined
              }
            />
          ) : null}

          {freezeOpen && currentMs ? (
            <FreezeForm
              today={today}
              busy={busyAction}
              onCancel={() => setFreezeOpen(false)}
              onSubmit={(values) =>
                void runAction(async () => {
                  await freezeMembership(apiFetch, currentMs.id, values);
                  setFreezeOpen(false);
                  return values.startDate > today ? "Freeze planned." : "Membership frozen.";
                })
              }
            />
          ) : null}

          {canSell && currentMs && (currentMs.status === "active" || currentMs.status === "expired") ? (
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
                {can("memberships.discount") ? (
                  <>
                    <input
                      aria-label="Renewal discount"
                      placeholder="Discount (optional)"
                      inputMode="decimal"
                      value={renewDiscountMajor}
                      onChange={(e) => setRenewDiscountMajor(e.target.value)}
                      className="field w-44"
                    />
                    {discountMinor !== null ? (
                      <input
                        aria-label="Renewal discount reason"
                        placeholder="Discount reason"
                        maxLength={200}
                        value={renewDiscountReason}
                        onChange={(e) => setRenewDiscountReason(e.target.value)}
                        className="field w-48"
                      />
                    ) : null}
                  </>
                ) : null}
                <Button
                  type="button"
                  disabled={!renewPlanVersionId || busyAction}
                  onClick={() => {
                    if (renewDiscountMajor.trim() && discountMinor === null) {
                      setFeedback({
                        tone: "error",
                        text: `Enter the discount as ${majorAmountRule(profile.currency)}.`,
                      });
                      return;
                    }
                    void runAction(async () => {
                      const data = await renewMembership(
                        apiFetch,
                        currentMs.id,
                        renewPlanVersionId,
                        null,
                        discountMinor !== null ? { discountMinor, discountReason: renewDiscountReason.trim() } : null,
                      );
                      setRenewDiscountMajor("");
                      setRenewDiscountReason("");
                      if (isWaiting(data)) return waitingText(data.approval);
                      // Renewal raises an open invoice: open the payment form on its amount so the desk collects in one go.
                      if (data.invoice.totalMinor > 0) {
                        setPayPrefillMinor(data.invoice.totalMinor);
                        setPayOpen(true);
                        return `Renewed. Invoice ${data.invoice.number} is open: collect payment above, or later from Billing.`;
                      }
                      return `Renewed. Invoice ${data.invoice.number} raised.`;
                    });
                  }}
                >
                  Renew membership
                </Button>
              </div>
            </div>
          ) : null}

          {canUpdate && currentMs && (currentMs.status === "active" || currentMs.status === "frozen") ? (
            editing ? (
              <MembershipControls
                membershipId={currentMs.id}
                autoRenew={currentMs.autoRenew}
                busy={busyAction}
                run={runAction}
                planVersions={planOptions}
              />
            ) : (
              <AutoRenewStatus on={currentMs.autoRenew} />
            )
          ) : null}

          {isDesk ? (
            <SuspensionControls
              memberId={profile.id}
              suspensions={profile.suspensions ?? []}
              anonymized={anonymized}
              editing={editing}
              onChanged={loadProfile}
            />
          ) : null}

          {editing && can("members.suspend") && !live ? (
            <LeftGymControls
              left={profile.status === "inactive"}
              busy={busyAction}
              onChange={(status) =>
                void runAction(async () => {
                  await updateMember(apiFetch, profile.id, profile.version, { status });
                  return status === "inactive" ? "Marked as left the gym." : "Member brought back.";
                })
              }
            />
          ) : null}

          {editing && can("members.transfer") && profile.status === "active" ? (
            <TransferMemberControls
              memberName={`${profile.firstName} ${profile.lastName}`}
              busy={busyAction}
              onTransfer={(input) =>
                runAction(async () => {
                  const moved = await transferMember(apiFetch, profile.id, input);
                  return `Moved to ${moved.branchName}. Their member ID there is ${moved.memberCode}.`;
                })
              }
            />
          ) : null}

          {editing && can("memberships.change") && currentMs && live ? (
            <CancelMembershipAction disabled={busyAction} onClick={() => setCancelConfirmOpen(true)} />
          ) : null}
        </Card>

        <TrainerCard
          currentName={activeTrainerEntry ? trainerName(activeTrainerEntry) : null}
          options={trainers.filter((t) => t.status === "active")}
          history={profile.trainerHistory.map((a) => ({
            id: a.id,
            name: trainerName(a),
            assignedFrom: a.assignedFrom,
            assignedTo: a.assignedTo,
          }))}
          canAssign={editing}
          busy={busyAction}
          onAssign={(trainerId) =>
            void runAction(async () => {
              await assignMemberTrainer(apiFetch, profile.id, profile.version, trainerId);
              return "Trainer assigned.";
            })
          }
        />
      </div>

      <div className="grid gap-6 @3xl:grid-cols-2">
        <CheckInsCard items={profile.recentAttendance} />
        <BookingsCard items={profile.upcomingBookings} />
      </div>

      {isDesk && consent ? (
        <ConsentCard
          key={JSON.stringify(consent)}
          initial={consent}
          busy={busyAction}
          editing={editing}
          onSave={(next) =>
            void runAction(async () => {
              await updateMessagingConsent(apiFetch, profile.id, { ...next, source: "member_profile" });
              return "Updated notification opt-in preferences.";
            })
          }
        />
      ) : null}

      {seesDevices && bioEnabled ? (
        <BiometricCard
          key={bioDevices.map((d) => d.id).join(",")}
          apiFetch={apiFetch}
          memberId={profile.id}
          memberCode={profile.memberCode}
          mappings={bioMappings}
          devices={bioDevices}
          editing={editing}
          run={runAction}
        />
      ) : null}

      {editing && can("members.delete") ? (
        <DangerZoneCard
          apiFetch={apiFetch}
          profile={profile}
          busy={busyAction}
          run={runAction}
          onError={(text) => setFeedback({ tone: "error", text })}
          onDeleted={() => router.push("/members")}
        />
      ) : null}

      {currentMs && cancelConfirmOpen ? (
        <CancelMembershipDialog
          memberName={`${profile.firstName} ${profile.lastName}`}
          onClose={() => setCancelConfirmOpen(false)}
          onConfirm={async (reason) => {
            await runAction(async () => {
              await cancelMembership(apiFetch, currentMs.id, { effectiveDate: null, reason });
              setCancelConfirmOpen(false);
              return "Membership cancelled (no automatic refund).";
            });
          }}
        />
      ) : null}
    </div>
  );
}
