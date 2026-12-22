"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CreditCard } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import {
  getInvoice,
  PaidInvoiceReceiptCard,
  recordPayment,
  type GeneratedInvoiceDocument,
  type GeneratedInvoiceLine,
} from "@/modules/billing";
import { enrollBiometricMember, removeBiometricMapping, resyncBiometricMapping } from "@/modules/biometrics";
import { cancelMembership, freezeMembership, renewMembership, resumeMembership } from "@/modules/memberships";
import {
  anonymizeMember,
  assignMemberTrainer,
  deleteMember,
  getMemberDeleteCheck,
  getMemberWorkspace,
  memberExportUrl,
  updateMember,
  updateMessagingConsent,
} from "../../api/members";
import { MemberStatusBadge } from "../../components/member-status-badge";
import { MembershipControls, SuspensionControls } from "./standing-controls";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import type { DemoPayment, DerivedMemberStatus } from "@/demo/types";
import { addDaysIso, formatMoneyMinor, formatDate } from "@/shared/lib/format";
import { ApiProblemError, useSession, type ApiFetch } from "@/shared/auth/session-context";
import { RequiredMark } from "@/shared/ui/required-mark";

// Server-mode member detail view, moved out of app/(operations)/members/[id]/page.tsx (now members/view) unchanged (RefactoringRoadmap R12).

interface ServerMemberProfile {
  id: string;
  memberCode: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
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

interface MemberBioMapping {
  id: string;
  deviceSerial: string;
  deviceName: string | null;
  externalUserId: string;
  syncStatus: string;
  accessTo: string | null;
  lastError: string | null;
}

interface MemberBioDevice {
  id: string;
  serialNumber: string;
  deviceName: string;
  revokedAt: string | null;
}

/** The workspace read, narrowed to the shape this view renders (the member is always present on success). */
async function loadWorkspace(apiFetch: ApiFetch, id: string): Promise<MemberWorkspaceResponse> {
  return (await getMemberWorkspace(apiFetch, id)) as MemberWorkspaceResponse;
}

interface MemberWorkspaceResponse {
  member: ServerMemberProfile;
  trainers: { items: ServerTrainerOption[] } | null;
  plans: { items: ServerPlanOption[] } | null;
  messagingConsent: { smsOptIn: boolean; whatsappOptIn: boolean; emailOptIn: boolean } | null;
  biometrics: { connector: { enabled: boolean } | null; devices: MemberBioDevice[] } | null;
  biometricMappings: { items: MemberBioMapping[] } | null;
  unavailable: string[];
}

interface MemberDeleteCheck {
  eligibleForHardDelete: boolean;
  eligibleForAnonymize: boolean;
  hasLegalHold: boolean;
  activeMembershipCount: number;
  membershipCount: number;
  invoiceCount: number;
  paymentCount: number;
  refundCount: number;
  attendanceCount: number;
  biometricMappingCount: number;
  hasLinkedPortalAccount: boolean;
  ownerMfaEnabled: boolean;
  blockers: string[];
  version: number;
}

export function ServerMemberDetailView({ id }: { id: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const enrolledParam = searchParams.get("enrolled") === "1";
  const invoiceIdParam = searchParams.get("invoiceId");
  const { user, branchId, branchName, authenticated, apiFetch } = useSession();
  const [profile, setProfile] = useState<ServerMemberProfile | null>(null);
  const [plans, setPlans] = useState<ServerPlanOption[]>([]);
  const [renewDiscountMajor, setRenewDiscountMajor] = useState("");
  const [renewDiscountReason, setRenewDiscountReason] = useState("");
  const [trainers, setTrainers] = useState<ServerTrainerOption[]>([]);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [freezeStart, setFreezeStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [freezeResume, setFreezeResume] = useState(() => addDaysIso(new Date().toISOString().slice(0, 10), 7));
  const [freezeReason, setFreezeReason] = useState("");
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [privacyActionMode, setPrivacyActionMode] = useState<"closed" | "delete" | "anonymize">("closed");
  const [deleteCheck, setDeleteCheck] = useState<MemberDeleteCheck | null>(null);
  const [deleteCheckLoading, setDeleteCheckLoading] = useState(false);
  const [privacyConfirmInput, setPrivacyConfirmInput] = useState("");
  const [privacyReason, setPrivacyReason] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [ownerTotp, setOwnerTotp] = useState("");
  const [renewPlanVersionId, setRenewPlanVersionId] = useState("");
  const [selectedTrainerId, setSelectedTrainerId] = useState("");
  const [bioEnabled, setBioEnabled] = useState(false);
  const [bioDevices, setBioDevices] = useState<MemberBioDevice[]>([]);
  const [bioMappings, setBioMappings] = useState<MemberBioMapping[]>([]);
  const [bioTargetSerial, setBioTargetSerial] = useState("");
  const [consent, setConsent] = useState<{ smsOptIn: boolean; whatsappOptIn: boolean; emailOptIn: boolean } | null>(
    null,
  );
  const [editOpen, setEditOpen] = useState(false);
  const [editFirstName, setEditFirstName] = useState("");
  const [editLastName, setEditLastName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editAllowDuplicate, setEditAllowDuplicate] = useState(false);
  const [editDuplicateReason, setEditDuplicateReason] = useState("");
  const [busyAction, setBusyAction] = useState(false);
  const [payBoxOpen, setPayBoxOpen] = useState(false);
  const [payMajor, setPayMajor] = useState("0");
  const [payMethod, setPayMethod] = useState<DemoPayment["method"]>("upi_manual");
  const [payReference, setPayReference] = useState("");
  const [paidInvoiceDoc, setPaidInvoiceDoc] = useState<GeneratedInvoiceDocument | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const isManagement = user?.role === "owner" || user?.role === "manager";
  const isDesk = isManagement || user?.role === "reception";

  // One request for the whole screen (GET /members/{id}/workspace). Feeds the caller's role may not read,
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
      if (ws.messagingConsent) setConsent(ws.messagingConsent);
      if (!isManagement) return;
      const devices = ws.biometrics?.devices ?? [];
      const activeDevs = devices.filter((d) => !d.revokedAt);
      setBioEnabled(Boolean(ws.biometrics?.connector?.enabled));
      setBioDevices(activeDevs);
      setBioMappings(ws.biometricMappings?.items ?? []);
      if (activeDevs.length > 0) setBioTargetSerial((prev) => prev || activeDevs[0]!.serialNumber);
    },
    [isDesk, isManagement],
  );

  const loadProfile = useCallback(async () => {
    try {
      applyWorkspace(await loadWorkspace(apiFetch, id), true);
    } catch (err) {
      setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load member profile.");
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
        if (active) setLoadError(err instanceof ApiProblemError ? err.message : "Member not found.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, applyWorkspace, authenticated, branchId, id]);

  if (loadError) {
    return (
      <div className="space-y-4">
        <PageHeader title="Member not found" backHref="/members" />
        <Card>
          <p role="alert" className="text-sm text-[var(--color-danger-text)]">
            {loadError}
          </p>
        </Card>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="space-y-4">
        <PageHeader title="Member profile" backHref="/members" />
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Loading member profile...</p>
        </Card>
      </div>
    );
  }

  const currentMs =
    profile.memberships.find((m) => m.status === "active" || m.status === "frozen" || m.status === "scheduled") ??
    profile.memberships[0] ??
    null;

  const activeTrainerEntry = profile.trainerHistory.find((a) => !a.assignedTo);
  const currentTrainer = trainers.find((t) => t.id === activeTrainerEntry?.trainerId) ?? null;

  const openEditProfile = () => {
    setEditFirstName(profile.firstName);
    setEditLastName(profile.lastName);
    setEditPhone(profile.phone ?? "");
    setEditEmail(profile.email ?? "");
    setEditNotes(profile.notes ?? "");
    setEditAllowDuplicate(Boolean(profile.allowDuplicatePhone));
    setEditDuplicateReason(profile.duplicatePhoneReason ?? "");
    setEditOpen((v) => !v);
  };

  const runAction = async (fn: () => Promise<string>) => {
    if (busyAction) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const msg = await fn();
      setFeedback(msg);
      await loadProfile();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Action failed.");
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${profile.firstName} ${profile.lastName}`}
        subtitle={`${profile.memberCode} · ${profile.phone ?? "No phone"} · ${profile.email ?? "No email"}`}
        breadcrumbs={[{ label: "Members", href: "/members" }, { label: `${profile.firstName} ${profile.lastName}` }]}
        status={<MemberStatusBadge status={profile.accessStatus} />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isDesk && profile.status !== "anonymized" ? (
              <Button type="button" variant="secondary" disabled={busyAction} onClick={openEditProfile}>
                {editOpen ? "Close edit" : "Edit profile"}
              </Button>
            ) : null}
            {isDesk ? (
              <Button asChild variant="secondary">
                <Link href={`/members/history?id=${profile.id}`}>History</Link>
              </Button>
            ) : null}
            {user?.role === "owner" ? (
              <Button asChild variant="secondary">
                <a href={memberExportUrl(profile.id)} download>
                  Export CSV
                </a>
              </Button>
            ) : null}
          </div>
        }
      />

      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm text-[var(--color-text-primary)]"
        >
          {feedback}
        </p>
      ) : null}

      {paidInvoiceDoc ? (
        <PaidInvoiceReceiptCard doc={paidInvoiceDoc} onDismiss={() => setPaidInvoiceDoc(null)} />
      ) : null}

      {isDesk && (profile.outstandingMinor ?? 0) > 0 && !paidInvoiceDoc ? (
        <Card className="no-print space-y-4 border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)]/25">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold tracking-wider text-[var(--color-accent-text)] uppercase">
                {enrolledParam ? "Enrollment Confirmed · Payment Pending" : "Outstanding Balance Due"}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-[var(--color-text-primary)]">
                Amount payable:{" "}
                <span className="tabular-nums text-[var(--color-accent-text)]">
                  {formatMoneyMinor(profile.outstandingMinor ?? 0, profile.currency)}
                </span>
              </p>
            </div>
            {!payBoxOpen && (profile.outstandingMinor ?? 0) > 0 ? (
              <Button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  setPayMajor(((profile.outstandingMinor ?? 0) / 100).toFixed(2).replace(/\.00$/, ""));
                  setPayBoxOpen(true);
                }}
              >
                <CreditCard className="h-4 w-4" aria-hidden="true" />
                <span>Pay now</span>
              </Button>
            ) : null}
          </div>

          {payBoxOpen ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const amountMinor = Math.round(Number(payMajor || "0") * 100);
                if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
                  setFeedback("Enter a positive payment amount.");
                  return;
                }
                void runAction(async () => {
                  const data = await recordPayment(apiFetch, {
                    memberId: profile.id,
                    amountMinor,
                    currency: profile.currency,
                    method: payMethod,
                    externalReference: payReference.trim() || null,
                  });

                  const resolvedInvoiceId = invoiceIdParam ?? data.allocations?.[0]?.invoiceId ?? null;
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
                  let invDetail: FetchedInvoicePayload | null = null;
                  if (resolvedInvoiceId) {
                    try {
                      invDetail = await getInvoice(apiFetch, resolvedInvoiceId);
                    } catch {
                      // Fallback to payment summary
                    }
                  }

                  setPaidInvoiceDoc({
                    invoiceId: invDetail?.id ?? resolvedInvoiceId,
                    invoiceNumber: invDetail?.number ?? null,
                    invoiceStatus: invDetail?.status ?? "paid",
                    issueDate: invDetail?.issueDate ?? null,
                    dueDate: invDetail?.dueDate ?? null,
                    totalMinor: invDetail?.totalMinor ?? data.payment.amountMinor,
                    allocatedMinor: invDetail?.allocatedMinor ?? data.payment.netAllocatedMinor,
                    outstandingMinor: invDetail?.outstandingMinor ?? 0,
                    lines: invDetail?.lines,
                    receiptNumber: `RCPT-${data.payment.id.slice(-6).toUpperCase()}`,
                    paymentId: data.payment.id,
                    branchName: branchName || "Forge Branch",
                    memberName: `${profile.firstName} ${profile.lastName}`.trim(),
                    memberCode: profile.memberCode,
                    amountPaidMinor: data.payment.amountMinor,
                    netAllocatedMinor: data.payment.netAllocatedMinor,
                    unallocatedMinor: data.payment.unallocatedMinor,
                    currency: data.payment.currency,
                    method: data.payment.method,
                    reference: payReference.trim() || null,
                    issuedAt: new Date().toISOString(),
                  });
                  setPayBoxOpen(false);
                  setPayReference("");
                  return "Payment completed and paid invoice generated below.";
                });
              }}
              className="grid gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 sm:grid-cols-4"
            >
              <div>
                <label htmlFor="prof-pay-amt" className="mb-1 block text-xs font-medium">
                  Amount ({profile.currency})
                </label>
                <input
                  id="prof-pay-amt"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={payMajor}
                  onChange={(e) => setPayMajor(e.target.value)}
                  className="min-h-10 w-full rounded border border-[var(--color-border)] px-2.5 text-sm tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="prof-pay-method" className="mb-1 block text-xs font-medium">
                  Method
                </label>
                <select
                  id="prof-pay-method"
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as DemoPayment["method"])}
                  className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 text-sm"
                >
                  <option value="upi_manual">UPI</option>
                  <option value="cash">Cash</option>
                  <option value="card_manual">Card (POS)</option>
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label htmlFor="prof-pay-ref" className="mb-1 block text-xs font-medium">
                  Reference / UTR
                </label>
                <input
                  id="prof-pay-ref"
                  placeholder="Optional UTR/Slip #"
                  value={payReference}
                  onChange={(e) => setPayReference(e.target.value)}
                  className="min-h-10 w-full rounded border border-[var(--color-border)] px-2.5 text-sm"
                />
              </div>
              <div className="flex items-end gap-2">
                <Button type="submit" disabled={busyAction} className="flex-1">
                  {busyAction ? "Paying..." : "Confirm & generate invoice"}
                </Button>
                <Button type="button" variant="secondary" disabled={busyAction} onClick={() => setPayBoxOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}
        </Card>
      ) : null}

      {editOpen && isDesk && profile.status !== "anonymized" ? (
        <Card>
          <CardTitle className="mb-3">Edit member profile</CardTitle>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(async () => {
                await updateMember(apiFetch, profile.id, profile.version, {
                  firstName: editFirstName.trim(),
                  lastName: editLastName.trim(),
                  phone: editPhone.trim() || null,
                  email: editEmail.trim() || null,
                  notes: editNotes.trim() || null,
                  ...(user?.role === "owner"
                    ? {
                        allowDuplicatePhone: editAllowDuplicate,
                        duplicatePhoneReason: editAllowDuplicate ? editDuplicateReason.trim() : null,
                      }
                    : {}),
                });
                setEditOpen(false);
                return "Member profile updated.";
              });
            }}
            className="space-y-3"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="edit-first-name" className="mb-1 block text-xs font-medium">
                  First name
                  <RequiredMark />
                </label>
                <input
                  id="edit-first-name"
                  required
                  value={editFirstName}
                  onChange={(e) => setEditFirstName(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="edit-last-name" className="mb-1 block text-xs font-medium">
                  Last name
                  <RequiredMark />
                </label>
                <input
                  id="edit-last-name"
                  required
                  value={editLastName}
                  onChange={(e) => setEditLastName(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="edit-phone" className="mb-1 block text-xs font-medium">
                  Mobile number
                  <RequiredMark />
                </label>
                <input
                  id="edit-phone"
                  type="tel"
                  required
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="+919000000099"
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="edit-email" className="mb-1 block text-xs font-medium">
                  Email
                  <RequiredMark />
                </label>
                <input
                  id="edit-email"
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="member@example.com"
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              </div>
            </div>
            <div>
              <label htmlFor="edit-notes" className="mb-1 block text-xs font-medium">
                Notes
              </label>
              <textarea
                id="edit-notes"
                rows={2}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5 text-sm text-[var(--color-text-primary)]"
              />
            </div>
            {user?.role === "owner" ? (
              <div className="space-y-2 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs">
                <label className="inline-flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={editAllowDuplicate}
                    onChange={(e) => setEditAllowDuplicate(e.target.checked)}
                  />
                  <span>Owner override: allow duplicate branch phone number</span>
                </label>
                {editAllowDuplicate ? (
                  <input
                    aria-label="Duplicate phone override reason"
                    required
                    placeholder="Required reason..."
                    value={editDuplicateReason}
                    onChange={(e) => setEditDuplicateReason(e.target.value)}
                    className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-sm"
                  />
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busyAction}>
                {busyAction ? "Saving..." : "Save changes"}
              </Button>
              <Button type="button" variant="secondary" disabled={busyAction} onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <CardTitle>Membership</CardTitle>
            {currentMs ? (
              <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                {currentMs.planName ? `${currentMs.planName} · ` : ""}
                {formatDate(currentMs.startDate)} to {formatDate(currentMs.endDate)} ({currentMs.status})
              </span>
            ) : null}
          </div>

          {isDesk ? (
            currentMs ? (
              <div className="flex flex-wrap gap-2">
                {currentMs.status === "active" ? (
                  <Button type="button" variant="secondary" onClick={() => setFreezeOpen((v) => !v)}>
                    Freeze membership
                  </Button>
                ) : null}
                {currentMs.status === "frozen" ? (
                  <Button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await resumeMembership(apiFetch, currentMs.id, "Staff resume");
                        return "Membership resumed.";
                      })
                    }
                  >
                    Resume now
                  </Button>
                ) : null}
                {isManagement && currentMs.status !== "cancelled" && currentMs.status !== "expired" ? (
                  <Button type="button" variant="danger" onClick={() => setCancelConfirmOpen(true)}>
                    Cancel membership
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-[var(--color-text-secondary)]">No membership on record.</p>
                <Button asChild>
                  <Link href={`/members/new?memberId=${encodeURIComponent(profile.id)}`}>Enroll in plan</Link>
                </Button>
              </div>
            )
          ) : null}

          {freezeOpen && currentMs ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(async () => {
                  await freezeMembership(apiFetch, currentMs.id, {
                    startDate: freezeStart,
                    plannedResumeDate: freezeResume,
                    reason: freezeReason,
                  });
                  setFreezeOpen(false);
                  return "Membership frozen.";
                });
              }}
              className="space-y-3 rounded-md bg-[var(--color-bg-subtle)] p-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="frz-start" className="mb-1 block text-xs font-medium">
                    Start date
                  </label>
                  <input
                    id="frz-start"
                    type="date"
                    required
                    value={freezeStart}
                    onChange={(e) => setFreezeStart(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="frz-resume" className="mb-1 block text-xs font-medium">
                    Planned resume date
                  </label>
                  <input
                    id="frz-resume"
                    type="date"
                    required
                    min={freezeStart}
                    value={freezeResume}
                    onChange={(e) => setFreezeResume(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="frz-reason" className="mb-1 block text-xs font-medium">
                  Reason
                  <RequiredMark />
                </label>
                <input
                  id="frz-reason"
                  required
                  value={freezeReason}
                  onChange={(e) => setFreezeReason(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit">Confirm freeze</Button>
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}

          {currentMs && (currentMs.status === "active" || currentMs.status === "expired") ? (
            <div id="renew" className="border-t border-[var(--color-border)] pt-3">
              <p className="mb-2 text-xs font-semibold uppercase text-[var(--color-text-secondary)]">Quick renew</p>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Renewal plan"
                  value={renewPlanVersionId}
                  onChange={(e) => setRenewPlanVersionId(e.target.value)}
                  className="min-h-11 min-w-0 max-w-full flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                >
                  {plans.filter((p) => p.active && p.versions.length > 0).length === 0 ? (
                    <option value="">No active plans</option>
                  ) : null}
                  {plans
                    .filter((p) => p.active && p.versions.length > 0)
                    .map((p) => {
                      const v = p.versions.at(-1);
                      if (!v) return null;
                      return (
                        <option key={v.id} value={v.id}>
                          {p.name} ({formatMoneyMinor(v.priceMinor, v.currency)})
                        </option>
                      );
                    })}
                </select>
                {isManagement ? (
                  <>
                    <input
                      aria-label="Renewal discount"
                      placeholder="Discount (optional)"
                      type="number"
                      min="0"
                      step="0.01"
                      value={renewDiscountMajor}
                      onChange={(e) => setRenewDiscountMajor(e.target.value)}
                      className="min-h-11 w-36 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                    />
                    {Number(renewDiscountMajor || "0") > 0 ? (
                      <input
                        aria-label="Renewal discount reason"
                        placeholder="Discount reason"
                        maxLength={200}
                        value={renewDiscountReason}
                        onChange={(e) => setRenewDiscountReason(e.target.value)}
                        className="min-h-11 w-48 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                      />
                    ) : null}
                  </>
                ) : null}
                <Button
                  type="button"
                  disabled={!renewPlanVersionId || busyAction}
                  onClick={() =>
                    void runAction(async () => {
                      const renewDiscountMinor = Math.round(Number(renewDiscountMajor || "0") * 100);
                      const data = await renewMembership(
                        apiFetch,
                        currentMs.id,
                        renewPlanVersionId,
                        null,
                        renewDiscountMinor > 0
                          ? { discountMinor: renewDiscountMinor, discountReason: renewDiscountReason.trim() }
                          : null,
                      );
                      setRenewDiscountMajor("");
                      setRenewDiscountReason("");
                      return `Renewed! Created invoice ${data.invoice.number} (status: open).`;
                    })
                  }
                >
                  Renew membership
                </Button>
              </div>
            </div>
          ) : null}

          {isDesk && currentMs && (currentMs.status === "active" || currentMs.status === "frozen") ? (
            <MembershipControls
              membershipId={currentMs.id}
              busy={busyAction}
              run={runAction}
              planVersions={plans
                .filter((p) => p.active && p.versions.length > 0)
                .flatMap((p) => {
                  const v = p.versions.at(-1);
                  return v ? [{ id: v.id, label: `${p.name} (${formatMoneyMinor(v.priceMinor, v.currency)})` }] : [];
                })}
            />
          ) : null}

          {isDesk ? <SuspensionControls memberId={profile.id} anonymized={profile.status === "anonymized"} /> : null}

          {user?.role === "owner" && profile.status !== "anonymized" ? (
            <div className="space-y-3 border-t border-[var(--color-border)] pt-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => {
                    const nextMode = privacyActionMode === "delete" ? "closed" : "delete";
                    setPrivacyActionMode(nextMode);
                    setPrivacyConfirmInput("");
                    setOwnerPassword("");
                    setOwnerTotp("");
                    if (nextMode !== "closed") {
                      setDeleteCheckLoading(true);
                      void getMemberDeleteCheck(apiFetch, profile.id)
                        .then((data) => {
                          setDeleteCheck(data);
                          if (!data.eligibleForHardDelete) {
                            setPrivacyActionMode("anonymize");
                          }
                        })
                        .catch((err) => {
                          setFeedback(
                            err instanceof ApiProblemError ? err.message : "Failed to run deletion pre-checks.",
                          );
                        })
                        .finally(() => setDeleteCheckLoading(false));
                    }
                  }}
                >
                  {privacyActionMode === "closed" ? "Owner Delete / Privacy Action" : "Close Owner Verification"}
                </Button>
              </div>

              {privacyActionMode !== "closed" ? (
                <div className="space-y-3 rounded-xl border border-[var(--color-danger)]/40 bg-[var(--color-danger-bg)] p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-[var(--color-danger-text)]">
                      Owner Verification &amp; Pre-Deletion Validation
                    </p>
                    {deleteCheck ? (
                      <div className="flex gap-1.5">
                        {deleteCheck.eligibleForHardDelete ? (
                          <button
                            type="button"
                            onClick={() => {
                              setPrivacyActionMode("delete");
                              setPrivacyConfirmInput("");
                            }}
                            className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                              privacyActionMode === "delete"
                                ? "bg-[var(--color-danger)] text-white"
                                : "border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]"
                            }`}
                          >
                            Permanent Delete
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            setPrivacyActionMode("anonymize");
                            setPrivacyConfirmInput("");
                          }}
                          className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                            privacyActionMode === "anonymize"
                              ? "bg-[var(--color-danger)] text-white"
                              : "border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]"
                          }`}
                        >
                          Anonymize PII
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {deleteCheckLoading ? (
                    <p className="text-[var(--color-text-secondary)]">
                      Checking ledger, memberships, attendance, and legal holds...
                    </p>
                  ) : deleteCheck ? (
                    <div className="space-y-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-[var(--color-text-primary)]">
                      <div className="grid gap-1.5 sm:grid-cols-3">
                        <span>
                          Legal holds: <strong>{deleteCheck.hasLegalHold ? "ACTIVE" : "None"}</strong>
                        </span>
                        <span>
                          Memberships: <strong>{deleteCheck.membershipCount}</strong>
                        </span>
                        <span>
                          Invoices: <strong>{deleteCheck.invoiceCount}</strong>
                        </span>
                        <span>
                          Payments/Refunds: <strong>{deleteCheck.paymentCount + deleteCheck.refundCount}</strong>
                        </span>
                        <span>
                          Attendance logs: <strong>{deleteCheck.attendanceCount}</strong>
                        </span>
                        <span>
                          Biometric links: <strong>{deleteCheck.biometricMappingCount}</strong>
                        </span>
                      </div>
                      {deleteCheck.blockers.length > 0 ? (
                        <div className="rounded-md bg-[var(--color-bg-subtle)] p-2 text-[var(--color-text-secondary)]">
                          <p className="font-semibold text-[var(--color-text-primary)]">
                            Permanent deletion is blocked to preserve double-entry ledgers:
                          </p>
                          <ul className="mt-1 list-disc pl-4">
                            {deleteCheck.blockers.map((b) => (
                              <li key={b}>{b}</li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        <p className="font-medium text-[var(--color-success-text)]">
                          Pre-checks passed: member has no financial, membership, attendance, or legal-hold blockers and
                          may be permanently deleted.
                        </p>
                      )}
                    </div>
                  ) : null}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const expectedToken =
                        privacyActionMode === "delete"
                          ? `DELETE ${profile.memberCode}`
                          : `ANONYMIZE ${profile.memberCode}`;
                      if (privacyConfirmInput !== expectedToken) {
                        setFeedback(`Confirmation text must match exactly: ${expectedToken}`);
                        return;
                      }
                      if (privacyReason.trim().length < 10) {
                        setFeedback("Verification reason must be at least 10 characters.");
                        return;
                      }
                      void runAction(async () => {
                        if (privacyActionMode === "delete") {
                          await deleteMember(apiFetch, profile.id, deleteCheck?.version ?? profile.version, {
                            reason: privacyReason.trim(),
                            confirmationText: privacyConfirmInput,
                            currentPassword: ownerPassword,
                            ...(ownerTotp.trim() ? { totpCode: ownerTotp.trim() } : {}),
                          });
                          setPrivacyActionMode("closed");
                          router.push("/members");
                          return `Member ${profile.memberCode} permanently deleted after Owner verification.`;
                        }
                        await anonymizeMember(apiFetch, profile.id, {
                          reason: privacyReason.trim(),
                          currentPassword: ownerPassword,
                          ...(ownerTotp.trim() ? { totpCode: ownerTotp.trim() } : {}),
                        });
                        setPrivacyActionMode("closed");
                        return "Personal details are removed; payment and attendance history is kept.";
                      });
                    }}
                    className="space-y-2.5"
                  >
                    <p className="text-[var(--color-danger-text)]">
                      {privacyActionMode === "delete"
                        ? "Irreversible hard delete: permanently removes this unbilled member profile, portal access, and biometric links, while writing an immutable tombstone."
                        : "Irreversible anonymization: scrubs personal details and blocks future check-ins while preserving audited ledger history."}
                    </p>
                    <input
                      aria-label={privacyActionMode === "delete" ? "Deletion reason" : "Anonymize reason"}
                      required
                      minLength={10}
                      placeholder={
                        privacyActionMode === "delete"
                          ? "Reason for permanent deletion (min 10 chars)..."
                          : "Approved deletion/anonymization reason (min 10 chars)..."
                      }
                      value={privacyReason}
                      onChange={(e) => setPrivacyReason(e.target.value)}
                      className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-sm text-[var(--color-text-primary)]"
                    />
                    <input
                      aria-label={privacyActionMode === "delete" ? "Delete confirmation" : "Anonymize confirmation"}
                      required
                      placeholder={`Type ${privacyActionMode === "delete" ? "DELETE" : "ANONYMIZE"} ${profile.memberCode}`}
                      value={privacyConfirmInput}
                      onChange={(e) => setPrivacyConfirmInput(e.target.value)}
                      className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 font-mono text-sm text-[var(--color-text-primary)]"
                    />
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="password"
                        aria-label="Owner current password"
                        required
                        autoComplete="current-password"
                        placeholder="Owner current password"
                        value={ownerPassword}
                        onChange={(e) => setOwnerPassword(e.target.value)}
                        className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-sm text-[var(--color-text-primary)]"
                      />
                      <input
                        aria-label="Owner MFA TOTP code"
                        inputMode="numeric"
                        maxLength={12}
                        required={Boolean(deleteCheck?.ownerMfaEnabled)}
                        placeholder={
                          deleteCheck?.ownerMfaEnabled
                            ? "6-digit authenticator code"
                            : "Authenticator code (if MFA enabled)"
                        }
                        value={ownerTotp}
                        onChange={(e) => setOwnerTotp(e.target.value)}
                        className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 font-mono text-sm text-[var(--color-text-primary)]"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="submit"
                        variant="danger"
                        disabled={
                          busyAction ||
                          (privacyActionMode === "delete" && !deleteCheck?.eligibleForHardDelete) ||
                          (privacyActionMode === "anonymize" && Boolean(deleteCheck?.hasLegalHold))
                        }
                      >
                        {privacyActionMode === "delete" ? "Confirm permanent delete" : "Confirm anonymization"}
                      </Button>
                      <Button type="button" variant="secondary" onClick={() => setPrivacyActionMode("closed")}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                </div>
              ) : null}
            </div>
          ) : null}
        </Card>

        <div className="space-y-4">
          {user?.role !== "trainer" && typeof profile.outstandingMinor === "number" ? (
            <Card>
              <CardTitle>Balances</CardTitle>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-[var(--color-text-secondary)]">Outstanding</dt>
                  <dd className="tabular-nums font-semibold text-[var(--color-danger-text)]">
                    {formatMoneyMinor(profile.outstandingMinor ?? 0, profile.currency)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[var(--color-text-secondary)]">Unallocated credit</dt>
                  <dd className="tabular-nums font-semibold text-[var(--color-success-text)]">
                    {formatMoneyMinor(profile.unallocatedMinor ?? 0, profile.currency)}
                  </dd>
                </div>
              </dl>
            </Card>
          ) : null}

          <Card>
            <CardTitle>Trainer assignment</CardTitle>
            <p className="mt-1 text-sm">
              Current: <strong>{currentTrainer?.name ?? "Unassigned"}</strong>
            </p>
            {isDesk ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <select
                  aria-label="Assign trainer"
                  value={selectedTrainerId}
                  onChange={(e) => setSelectedTrainerId(e.target.value)}
                  className="min-h-11 min-w-0 flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                >
                  <option value="">Select trainer...</option>
                  {trainers
                    .filter((t) => t.status === "active")
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!selectedTrainerId || busyAction}
                  onClick={() => {
                    if (!selectedTrainerId) return;
                    void runAction(async () => {
                      await assignMemberTrainer(apiFetch, profile.id, selectedTrainerId);
                      return "Trainer assigned.";
                    });
                  }}
                >
                  Assign
                </Button>
              </div>
            ) : null}
            {profile.trainerHistory.length > 0 ? (
              <ul className="mt-3 space-y-1 text-xs text-[var(--color-text-secondary)]">
                {profile.trainerHistory.map((a) => {
                  const t = trainers.find((tr) => tr.id === a.trainerId);
                  return (
                    <li key={a.id}>
                      {t?.name ?? a.trainerName ?? a.trainerId}: {a.assignedFrom} → {a.assignedTo ?? "Present"}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Card>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle>Last 10 check-ins</CardTitle>
          {profile.recentAttendance.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No check-ins recorded.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {profile.recentAttendance.map((a) => (
                <li key={a.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                  <span className="tabular-nums">{formatDate(a.gymDay)}</span>
                  <span className="text-xs text-[var(--color-text-secondary)]">{a.source}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Upcoming class bookings</CardTitle>
          {profile.upcomingBookings.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No active bookings.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {profile.upcomingBookings.map((b) => (
                <li key={b.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                  <Link
                    href={`/classes/view?id=${b.classId}`}
                    className="text-[var(--color-accent-text)] hover:underline"
                  >
                    {b.className}
                  </Link>
                  <span className="text-xs uppercase">{b.status}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {isDesk && consent ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Notification consent (SMS / WhatsApp / email)</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Reminder jobs respect per-channel opt-in consent before dispatching.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                void runAction(async () => {
                  await updateMessagingConsent(apiFetch, profile.id, { ...consent, source: "member_profile" });
                  return "Updated notification opt-in preferences.";
                })
              }
            >
              Save preferences
            </Button>
          </div>
          <div className="flex flex-wrap gap-5 text-xs">
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={consent.smsOptIn}
                onChange={(e) => setConsent((c) => (c ? { ...c, smsOptIn: e.target.checked } : c))}
              />
              <span>SMS Opt-In</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={consent.whatsappOptIn}
                onChange={(e) => setConsent((c) => (c ? { ...c, whatsappOptIn: e.target.checked } : c))}
              />
              <span>WhatsApp Opt-In</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={consent.emailOptIn}
                onChange={(e) => setConsent((c) => (c ? { ...c, emailOptIn: e.target.checked } : c))}
              />
              <span>Email Opt-In</span>
            </label>
          </div>
        </Card>
      ) : null}

      {isManagement && bioEnabled ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Biometric access terminals (TimeWatch iDMS)</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Manage hardware access sync for {profile.memberCode}. Validity windows follow active membership dates.
              </p>
            </div>
            <Link
              href="/settings/integrations"
              className="text-xs font-medium text-[var(--color-accent-text)] hover:underline"
            >
              Integration settings →
            </Link>
          </div>

          {bioMappings.length > 0 ? (
            <ul className="space-y-2 text-xs">
              {bioMappings.map((mp) => (
                <li
                  key={mp.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--color-text-primary)]">
                        {mp.deviceName ?? mp.deviceSerial}
                      </span>
                      <StatusBadge
                        tone={mp.syncStatus === "synced" ? "active" : mp.syncStatus === "failed" ? "danger" : "warning"}
                        label={mp.syncStatus}
                      />
                    </div>
                    <p className="mt-0.5 text-[var(--color-text-secondary)]">
                      UserID: <span className="font-mono">{mp.externalUserId}</span>
                      {mp.accessTo ? ` · Valid thru ${mp.accessTo.slice(0, 10)}` : " · Suspended"}
                      {mp.lastError ? ` · ${mp.lastError}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void runAction(async () => {
                          await resyncBiometricMapping(apiFetch, mp.id);
                          return `Re-synced ${mp.deviceSerial}.`;
                        })
                      }
                    >
                      Re-sync
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        void runAction(async () => {
                          await removeBiometricMapping(apiFetch, mp.id);
                          return `Removed from ${mp.deviceSerial}.`;
                        })
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[var(--color-text-secondary)]">Not enrolled on any biometric terminal yet.</p>
          )}

          {bioDevices.length > 0 ? (
            <div className="flex flex-wrap items-end gap-2 pt-1">
              <div className="min-w-52 flex-1">
                <label htmlFor="mem-bio-serial" className="mb-1 block text-xs font-medium">
                  Enroll on terminal
                </label>
                <select
                  id="mem-bio-serial"
                  value={bioTargetSerial}
                  onChange={(e) => setBioTargetSerial(e.target.value)}
                  className="min-h-10 w-full rounded border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2 text-xs"
                >
                  {bioDevices.map((d) => (
                    <option key={d.id} value={d.serialNumber}>
                      {d.deviceName} ({d.serialNumber})
                    </option>
                  ))}
                </select>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  void runAction(async () => {
                    await enrollBiometricMember(apiFetch, {
                      memberId: profile.id,
                      serial: bioTargetSerial,
                      externalUserId: profile.memberCode,
                    });
                    return `Synced biometric access to ${bioTargetSerial}.`;
                  })
                }
              >
                Enroll / Sync
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}

      {currentMs ? (
        <ConfirmDialog
          open={cancelConfirmOpen}
          onOpenChange={setCancelConfirmOpen}
          title="Cancel membership"
          description={`Cancel ${profile.firstName} ${profile.lastName}'s membership immediately?`}
          consequence="Status becomes cancelled immediately. No automatic refund is issued."
          confirmLabel="Cancel membership"
          onConfirm={async () => {
            await runAction(async () => {
              await cancelMembership(apiFetch, currentMs.id, {
                effectiveDate: null,
                reason: "Staff cancelled immediately",
              });
              setCancelConfirmOpen(false);
              return "Membership cancelled (no automatic refund).";
            });
          }}
        />
      ) : null}
    </div>
  );
}
