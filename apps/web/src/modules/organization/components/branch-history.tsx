"use client";

import React from "react";
import { useApiPages } from "@/shared/api/use-api-read";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { formatStatus, formatDateTime } from "@/shared/lib/format";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { listBranchHistory, type BranchHistoryItem, type ManagedBranch } from "../api/branches";

const ACTIONS: Record<string, string> = {
  "setup.completed": "Forge was set up with this branch",
  "branch.created": "Branch added",
  "branch.closed": "Branch closed",
  "branch.reopened": "Branch reopened",
  "settings.updated": "Details changed",
  "integration.provider_updated": "Connected service changed",
  "biometric.connector_updated": "Door device connection changed",
};

const FIELDS: Record<string, string> = {
  name: "name",
  timeZone: "time zone",
  currency: "currency",
  defaultCountryCode: "country code",
  financialYearStartMonth: "financial year start",
  address: "address",
  upiVpa: "UPI ID",
  upiPayeeName: "UPI payee name",
  policies: "gym rules",
};

/** The part of the stored details worth a line: the closing reason, or which fields changed. */
export function historyDetail({ metadataJson }: Pick<BranchHistoryItem, "metadataJson">): string | null {
  try {
    const { reason, changedFields } = JSON.parse(metadataJson) as { reason?: unknown; changedFields?: unknown };
    if (typeof reason === "string") return reason;
    if (Array.isArray(changedFields)) return changedFields.map((field) => FIELDS[field] ?? String(field)).join(", ");
  } catch {
    // Not worth failing the list over one unreadable row.
  }
  return null;
}

/** Who changed the branch and when; read when it is opened, and again after each saved change (`version`). */
export function BranchHistory({ branch }: { branch: ManagedBranch }) {
  const timeZone = useBranchTimeZone();
  const read = useApiPages(
    `branch-history:${branch.id}:${branch.version}`,
    (apiFetch, cursor) => listBranchHistory(apiFetch, branch.id, cursor),
    "The change history could not be loaded.",
  );
  return (
    <ReadSection read={read} label="change history" rows={4}>
      {() => (
        <div className="space-y-3">
          {read.items.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">No changes recorded yet.</p>
          ) : (
            <ol className="divide-y divide-[var(--color-border)]">
              {read.items.map((item) => {
                const detail = historyDetail(item);
                return (
                  <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-[var(--color-text-primary)]">
                        {ACTIONS[item.action] ?? formatStatus(item.action)}
                      </p>
                      {detail ? <p className="text-xs text-[var(--color-text-secondary)]">{detail}</p> : null}
                    </div>
                    <p className="text-xs text-[var(--color-text-secondary)] tabular-nums">
                      {item.actorName ?? "Forge"} · {formatDateTime(item.occurredAt, timeZone)}
                    </p>
                  </li>
                );
              })}
            </ol>
          )}
          <LoadMore read={read} label="Load older changes" />
        </div>
      )}
    </ReadSection>
  );
}
