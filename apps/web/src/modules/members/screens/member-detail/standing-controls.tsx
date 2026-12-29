"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import { isWaiting, waitingText } from "@/shared/api/approvals";
import { Button, Notice, StatusBadge, fieldClass } from "@/shared/ui";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate } from "@/shared/lib/format";
import { majorToMinor, minorUnitStep } from "@/shared/lib/money";
import { changeMembershipPlan, setAutoRenew } from "@/modules/memberships";
import { reactivateMember, suspendMember, type MemberSuspension } from "../../api/standing";
import { AutoRenewSwitch } from "./membership-parts";

export interface PlanVersionOption {
  id: string;
  label: string;
}

type Run = (fn: () => Promise<string>) => Promise<void>;

/**
 * WF-13/14: suspend and reactivate (management, in Edit mode). A suspended member is refused at check-in, booking and
 * devices, so an open suspension is always shown.
 */
export function SuspensionControls({
  memberId,
  suspensions,
  anonymized,
  editing,
  onChanged,
}: {
  memberId: string;
  suspensions: MemberSuspension[];
  anonymized: boolean;
  editing: boolean;
  /** Reads the member again after a change. */
  onChanged: () => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const management = useCan()("members.suspend") && editing;
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const act = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
      setReason("");
      setNote("");
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "The change was not saved.");
    }
  };

  const open = suspensions.find((s) => s.liftedAt === null) ?? null;
  if (!open && (!management || anonymized)) return <Notice tone="error">{error}</Notice>;

  return (
    <div className="space-y-2 border-t border-[var(--color-border)] pt-3">
      <Notice tone="error">{error}</Notice>
      {open ? (
        <>
          <p className="text-sm">
            <StatusBadge tone="danger" label="Suspended" /> since {formatDate(open.suspendedAt)}: {open.reason}
          </p>
          {management ? (
            <div className="flex flex-wrap gap-2">
              <input
                aria-label="Reactivation note"
                placeholder="Note (optional)"
                className="field min-w-0 flex-1 bg-transparent"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <Button
                type="button"
                onClick={() => void act(() => reactivateMember(apiFetch, memberId, note.trim() || null))}
              >
                Reactivate member
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Suspension reason"
            placeholder="Suspension reason"
            maxLength={300}
            className="field min-w-0 flex-1 bg-transparent"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button
            type="button"
            variant="danger"
            disabled={!reason.trim()}
            onClick={() => void act(() => suspendMember(apiFetch, memberId, reason.trim()))}
          >
            Suspend member
          </Button>
        </div>
      )}
    </div>
  );
}

/** WF-11/12 plan change (management, effective today, no proration) and WF-18 auto-renew flag (desk). */
export function MembershipControls({
  membershipId,
  autoRenew,
  planVersions,
  busy,
  run,
}: {
  membershipId: string;
  autoRenew: boolean;
  planVersions: PlanVersionOption[];
  busy: boolean;
  run: Run;
}) {
  const { apiFetch } = useSession();
  const management = useCan()("memberships.change");
  const [versionId, setVersionId] = useState("");
  const [discountMajor, setDiscountMajor] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const discountMinor = majorToMinor(discountMajor);

  return (
    <div className="space-y-3 border-t border-[var(--color-border)] pt-3">
      <AutoRenewSwitch
        on={autoRenew}
        busy={busy}
        onChange={(on) =>
          void run(async () => {
            await setAutoRenew(apiFetch, membershipId, on);
            return on ? "Auto-renew is on for this membership." : "Auto-renew is off for this membership.";
          })
        }
      />
      {management ? (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase text-[var(--color-text-secondary)]">
            Change plan (ends this membership today and starts the new plan today)
          </p>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="New plan"
              className="field min-w-0 flex-1 bg-transparent"
              value={versionId}
              onChange={(e) => setVersionId(e.target.value)}
            >
              <option value="">Choose a plan…</option>
              {planVersions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <input
              aria-label="Discount"
              placeholder="Discount (optional)"
              type="number"
              min="0"
              step={minorUnitStep()}
              className="field w-36 bg-transparent"
              value={discountMajor}
              onChange={(e) => setDiscountMajor(e.target.value)}
            />
            {discountMinor > 0 ? (
              <input
                aria-label="Discount reason"
                placeholder="Discount reason"
                maxLength={200}
                className={fieldClass + " sm:w-48"}
                value={discountReason}
                onChange={(e) => setDiscountReason(e.target.value)}
              />
            ) : null}
            <Button
              type="button"
              disabled={!versionId || busy}
              onClick={() =>
                void run(async () => {
                  const data = await changeMembershipPlan(
                    apiFetch,
                    membershipId,
                    versionId,
                    discountMinor > 0 ? { discountMinor, discountReason: discountReason.trim() } : null,
                  );
                  setVersionId("");
                  setDiscountMajor("");
                  setDiscountReason("");
                  if (isWaiting(data)) return waitingText(data.approval);
                  return `Plan changed. Created invoice ${data.invoice.number}.`;
                })
              }
            >
              Change plan
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
