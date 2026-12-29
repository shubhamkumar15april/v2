"use client";

import React, { useState } from "react";
import { useSession } from "@/shared/auth/session-context";
import { formatDateTime } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { Notice } from "@/shared/ui/notice";
import { StatusBadge } from "@/shared/ui/status-badge";
import { endOwnSession, type Account } from "../api/account";

/** Where the account is signed in, with signing out here, on one other device, or everywhere. */
export function DevicesCard({ sessions, onEnded }: { sessions: Account["sessions"]; onEnded: () => Promise<void> }) {
  const { apiFetch, logout } = useSession();
  const timeZone = useBranchTimeZone();
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (what: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Signing out did not work. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="space-y-3">
      <CardTitle>Signed-in devices</CardTitle>
      <Notice tone="error">{error}</Notice>
      <ul className="divide-y divide-[var(--color-border)]">
        {sessions.map((device) => (
          <li key={device.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">{device.clientSummary ?? "Unknown device"}</p>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Last used {formatDateTime(device.lastSeenAt, timeZone)}
              </p>
            </div>
            {device.current ? (
              <StatusBadge tone="active" label="This device" />
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={busy === device.id}
                aria-label={`Sign out ${device.clientSummary ?? "unknown device"}`}
                onClick={() =>
                  void run(device.id, async () => {
                    await endOwnSession(apiFetch, device.id);
                    await onEnded();
                  })
                }
              >
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-4">
        <Button
          type="button"
          variant="secondary"
          loading={busy === "device"}
          onClick={() => void run("device", () => logout())}
        >
          Sign out of this device
        </Button>
        <Button type="button" variant="danger" onClick={() => setAsking(true)}>
          Sign out everywhere
        </Button>
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Sign out everywhere?"
        description="This ends every session of your account, on this device too."
        consequence="Anything not saved on those devices is lost."
        confirmLabel="Sign out everywhere"
        onConfirm={async () => {
          await run("everywhere", () => logout({ everywhere: true }));
          setAsking(false);
        }}
      />
    </Card>
  );
}
