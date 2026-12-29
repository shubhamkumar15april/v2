"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import Link from "next/link";
import { Button, Card, CardTitle, Notice } from "@/shared/ui";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { useApiPages } from "@/shared/api/use-api-read";
import type { ScreenRead } from "@/shared/api/use-screen-read";
import type { RenewalsWorkspace } from "@/modules/leads";
import { ApiProblemError, useSession, type ApiFetch } from "@/shared/auth/session-context";
import { formatDate } from "@/shared/lib/format";
import { listInactiveMembers } from "@/modules/members";
import { queueOverdueReminders } from "@/modules/billing";
import { runAutoRenewals } from "../../api/memberships";

/** The period the page's opening request (GET /renewals?include=inactive) answers. */
const OPENING_DAYS = 14;

/**
 * WF-18 auto-renew run and WF-19 overdue reminders (management, run by hand), and the WF-47 inactive-members
 * report (desk). Neither run charges anyone: auto-renew raises invoices and reminders are queued for delivery.
 */
export function RetentionTools({ screen }: { screen: ScreenRead<RenewalsWorkspace> }) {
  const { apiFetch } = useSession();
  const management = useCan()("renewals.run");
  const [days, setDays] = useState(OPENING_DAYS);
  const readInactive = (api: ApiFetch, cursor: string | null) => listInactiveMembers(api, { days, limit: 50, cursor });
  const inactive = useApiPages(
    `renewals/inactive/${days}`,
    days === OPENING_DAYS ? screen.pages("inactive", readInactive) : readInactive,
    "Failed to load inactive members.",
  );
  const [channel, setChannel] = useState<"sms" | "whatsapp" | "email">("whatsapp");
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const run = async (action: () => Promise<string>) => {
    setError(null);
    setFeedback(null);
    try {
      setFeedback(await action());
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "The run did not complete.");
    }
  };

  return (
    <div className="grid gap-6 @3xl:grid-cols-3">
      {management ? (
        <Card>
          <CardTitle className="mb-3">Automation</CardTitle>
          <div className="space-y-3 text-sm">
            <p className="text-[var(--color-text-secondary)]">
              Renew memberships marked auto-renew that end within the renewal window. Each renewal raises an invoice.
            </p>
            <Button
              variant="secondary"
              onClick={() =>
                void run(async () => {
                  const result = await runAutoRenewals(apiFetch);
                  const skipped = result.skipped.map((s) => s.reason).join(" ");
                  return `${result.renewed.length} renewed, ${result.skipped.length} skipped.${skipped ? ` ${skipped}` : ""}`;
                })
              }
            >
              Run auto-renewals
            </Button>
            <label className="flex items-center gap-2 text-xs font-medium">
              Channel
              <select
                className="field bg-transparent"
                value={channel}
                onChange={(e) => setChannel(e.target.value as typeof channel)}
              >
                <option value="whatsapp">WhatsApp</option>
                <option value="sms">SMS</option>
                <option value="email">Email</option>
              </select>
            </label>
            <Button
              variant="secondary"
              onClick={() =>
                void run(async () => {
                  const result = await queueOverdueReminders(apiFetch, channel);
                  return `${result.queued} overdue-invoice reminders queued.`;
                })
              }
            >
              Queue overdue reminders
            </Button>
            <Notice tone="error">{error}</Notice>
            <Notice tone="success">{feedback}</Notice>
          </div>
        </Card>
      ) : null}
      <Card className={management ? "@3xl:col-span-2" : "@3xl:col-span-3"}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <CardTitle>Inactive members</CardTitle>
          <label className="flex items-center gap-2 text-xs font-medium">
            No visit for
            <select className="field bg-transparent" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={7}>7 days</option>
              <option value={14}>14 days</option>
              <option value={30}>30 days</option>
              <option value={60}>60 days</option>
            </select>
          </label>
        </div>
        <ReadSection read={inactive} label="inactive members" rows={3}>
          {({ items }) =>
            items.length > 0 ? (
              <ul className="divide-y divide-[var(--color-border)] text-sm">
                {items.map((m) => (
                  <li key={m.memberId} className="flex flex-wrap justify-between gap-2 py-2">
                    <Link
                      href={`/members/view?id=${encodeURIComponent(m.memberId)}`}
                      className="font-medium hover:underline"
                    >
                      {m.memberName} <span className="text-[var(--color-text-secondary)]">{m.memberCode}</span>
                    </Link>
                    <span className="text-[var(--color-text-secondary)]">
                      Last visit {m.lastCheckInAt ? formatDate(m.lastCheckInAt) : "never"} · ends{" "}
                      {formatDate(m.membershipEndDate)}
                      {m.phone ? ` · ${m.phone}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--color-text-secondary)]">
                No inactive members with a current membership.
              </p>
            )
          }
        </ReadSection>
        <LoadMore read={inactive} label="Load more inactive members" className="mt-3" />
      </Card>
    </div>
  );
}
