"use client";

import React from "react";
import { formatDateTime } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { Card, CardTitle } from "@/shared/ui/card";
import { StatusBadge } from "@/shared/ui/status-badge";
import type { Account } from "../api/account";

type Activity = Account["activity"][number];

const methods: Record<string, string> = {
  password: "with your password",
  "email-code": "with an email code",
  "two-step": "with two-step sign-in",
};
const titles: Record<string, string> = {
  "auth.sign_in_failed": "Failed sign-in",
  "auth.step_up_failed": "Wrong password when confirming a change",
  "user.password_changed": "Password changed",
  "user.password_recovered": "Password set again by email code",
  "user.password_reset": "Password reset for you",
  "user.email_changed": "Email address changed",
  "auth.mfa_enabled": "Two-step sign-in turned on",
  "auth.mfa_disabled": "Two-step sign-in turned off",
  "auth.mfa_reset": "Two-step sign-in reset for you",
  "auth.mfa_recovery_codes_replaced": "New recovery codes",
  "role.assigned": "A role was given to you",
  "role.revoked": "A role was ended",
  "role.expired": "A role reached its last day",
  "role.permissions_changed": "Your permissions were changed",
};
const titleOf = ({ action, method }: Activity) =>
  action === "auth.signed_in"
    ? `Signed in ${methods[method ?? ""] ?? ""}`.trim()
    : (titles[action] ?? "Account changed");

/** What happened to the account lately, so that its holder notices what was not them. */
export function ActivityCard({ activity }: { activity: Account["activity"] }) {
  const timeZone = useBranchTimeZone();
  return (
    <Card className="space-y-3">
      <CardTitle>Recent activity</CardTitle>
      <p className="text-sm text-[var(--color-text-secondary)]">
        Something you do not recognise? Change your password and sign out everywhere.
      </p>
      {activity.length === 0 ? (
        <p className="text-sm text-[var(--color-text-secondary)]">Nothing recorded yet.</p>
      ) : (
        <ul aria-label="Recent activity" className="divide-y divide-[var(--color-border)]">
          {activity.map((event) => (
            <li key={event.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{titleOf(event)}</p>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {formatDateTime(event.occurredAt, timeZone)}
                  {event.ipAddress ? ` · from ${event.ipAddress}` : ""}
                </p>
              </div>
              {event.locked ? <StatusBadge tone="danger" label="Account locked" /> : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
