"use client";

import React, { useState } from "react";
import type { ApiPagedRead } from "@/shared/api/use-api-read";
import { useSession } from "@/shared/auth/session-context";
import { formatDateTime } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { LoadMore } from "@/shared/ui/list-footer";
import { Notice } from "@/shared/ui/notice";
import { ReadSection } from "@/shared/ui/read-section";
import { withdrawInvitation, type Invitation, type InvitationPage } from "../../api/roles";

/** The new invitation's link. The server keeps only a hash of its secret, so this is the one time it can be copied. */
export function InvitationLink({
  name,
  email,
  token,
  emailed,
}: {
  name: string;
  email: string;
  token: string;
  emailed: boolean;
}) {
  const [copied, setCopied] = useState(false);
  // After the #, so the secret is never sent to a server or kept in its logs.
  const link = `${window.location.origin}/invitation#${token}`;
  return (
    <div
      role="status"
      className="space-y-2 rounded-lg border border-[var(--color-info)]/40 bg-[var(--color-info-bg)] p-4 text-sm"
    >
      <p className="font-semibold text-[var(--color-info-text)]">
        {emailed ? `We emailed this link to ${name}` : `Send this link to ${name}`}
      </p>
      <p className="font-mono text-xs break-all text-[var(--color-text-primary)] select-all">{link}</p>
      <p className="text-xs text-[var(--color-text-secondary)]">
        It is shown only now, works once and is for {email}.{" "}
        {emailed ? "If the email does not arrive, pass it on yourself." : "No email was sent."}
      </p>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => void navigator.clipboard?.writeText(link).then(() => setCopied(true))}
      >
        {copied ? "Copied" : "Copy link"}
      </Button>
    </div>
  );
}

/** Invitations nobody has accepted yet. */
export function InvitationList({
  read,
  onWithdrawn,
}: {
  read: ApiPagedRead<InvitationPage>;
  onWithdrawn: (message: string) => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const timeZone = useBranchTimeZone();
  const [withdrawing, setWithdrawing] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const withdraw = async () => {
    if (!withdrawing || busy) return;
    setBusy(true);
    setError(null);
    try {
      await withdrawInvitation(apiFetch, withdrawing);
      await onWithdrawn(`The invitation for ${withdrawing.displayName} no longer works.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The invitation could not be withdrawn.");
    } finally {
      setWithdrawing(null);
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-3">
      <CardTitle>Open invitations</CardTitle>
      <Notice tone="error">{error}</Notice>
      <ReadSection read={read} label="invitations" rows={2} placeholderClassName="min-h-16">
        {() =>
          read.items.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">Nobody is waiting to join.</p>
          ) : (
            <>
              <ul className="divide-y divide-[var(--color-border)]">
                {read.items.map((invitation) => (
                  <li key={invitation.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0">
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="truncate font-medium">
                        {invitation.displayName}
                        <span className="font-normal text-[var(--color-text-secondary)]"> · {invitation.email}</span>
                      </p>
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        {invitation.roleName}, {invitation.branchName ?? "whole organization"} · until{" "}
                        {formatDateTime(invitation.expiresAt, timeZone)}
                      </p>
                    </div>
                    {invitation.canRevoke ? (
                      <Button type="button" size="sm" variant="secondary" onClick={() => setWithdrawing(invitation)}>
                        Withdraw
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
              <LoadMore read={read} label="Load more invitations" />
            </>
          )
        }
      </ReadSection>
      <ConfirmDialog
        open={withdrawing !== null}
        onOpenChange={(open) => !open && setWithdrawing(null)}
        title="Withdraw this invitation?"
        description={`The link sent to ${withdrawing?.displayName ?? "this person"} stops working.`}
        consequence="To invite them again, create a new invitation."
        confirmLabel="Withdraw"
        loading={busy}
        onConfirm={() => void withdraw()}
      />
    </Card>
  );
}
