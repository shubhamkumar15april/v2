import React from "react";
import { connectorTone } from "../lib/connector-status";
import { StatusBadge } from "./status-badge";

/** A connection's status line (shared/lib/connector-status.ts): a badge, with the reason of a failure under it. */
export function ConnectorStatusBadge({ status }: { status: string }) {
  const at = status.startsWith("Failed") ? status.indexOf(": ") : -1;
  const label = at > 0 ? status.slice(0, at) : status;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 sm:items-end">
      <StatusBadge tone={connectorTone(status)} label={label} />
      {at > 0 ? (
        <p className="text-xs break-words text-[var(--color-danger-text)] sm:text-right">{status.slice(at + 2)}</p>
      ) : null}
    </div>
  );
}
