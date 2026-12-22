"use client";

import React, { useEffect, useState } from "react";
import { Button, Notice, StatusBadge, fieldClass } from "@/shared/ui";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { formatDate } from "@/shared/lib/format";
import { changeMembershipPlan, setAutoRenew } from "@/modules/memberships";
import { getSuspensions, reactivateMember, suspendMember, type MemberSuspensions } from "../../api/standing";

export interface PlanVersionOption {
  id: string;
  label: string;
}

type Run = (fn: () => Promise<string>) => Promise<void>;

/** WF-13/14: suspend and reactivate (management). A suspended member is refused at check-in, booking and devices. */
export function SuspensionControls({ memberId, anonymized }: { memberId: string; anonymized: boolean }) {
  const { apiFetch, user } = useSession();
  const management = user?.role === "owner" || user?.role === "manager";
  const [state, setState] = useState<MemberSuspensions | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Bumped after every write so the effect below reads again.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    void getSuspensions(apiFetch, memberId)
      .then((value) => {
        if (active) setState(value);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load suspension status.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, memberId, reload]);

  const act = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
      setReason("");
      setNote("");
      setReload((n) => n + 1);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "The change was not saved.");
    }
  };

  const open = state?.items.find((s) => s.liftedAt === null) ?? null;
  if (!state || (!open && (!management || anonymized))) return <Notice tone="error">{error}</Notice>;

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
                className="min-h-11 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-transparent px-3 text-sm"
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
            className="min-h-11 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-transparent px-3 text-sm"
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
  planVersions,
  busy,
  run,
}: {
  membershipId: string;
  planVersions: PlanVersionOption[];
  busy: boolean;
  run: Run;
}) {
  const { apiFetch, user } = useSession();
  const management = user?.role === "owner" || user?.role === "manager";
  const [versionId, setVersionId] = useState("");
  const [discountMajor, setDiscountMajor] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const discountMinor = Math.round(Number(discountMajor || "0") * 100);

  return (
    <div className="space-y-3 border-t border-[var(--color-border)] pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase text-[var(--color-text-secondary)]">Auto-renew</span>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await setAutoRenew(apiFetch, membershipId, true);
              return "Auto-renew is on for this membership.";
            })
          }
        >
          Turn on
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await setAutoRenew(apiFetch, membershipId, false);
              return "Auto-renew is off for this membership.";
            })
          }
        >
          Turn off
        </Button>
      </div>
      {management ? (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase text-[var(--color-text-secondary)]">
            Change plan (ends this membership today and starts the new plan today)
          </p>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="New plan"
              className="min-h-11 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-transparent px-3 text-sm"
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
              step="0.01"
              className="min-h-11 w-36 rounded-md border border-[var(--color-border)] bg-transparent px-3 text-sm"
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
