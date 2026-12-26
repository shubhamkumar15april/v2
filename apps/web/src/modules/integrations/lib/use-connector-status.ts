"use client";

import { connectorStatus } from "@/shared/lib/connector-status";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { dayInZone } from "@/shared/lib/zoned-time";
import type { ProviderConnector } from "../api/providers";

/** The status line of a saved connector, dated in the branch's time zone. */
export function useConnectorStatus(connector: ProviderConnector | undefined): string {
  const timeZone = useBranchTimeZone();
  return connectorStatus(
    connector && {
      enabled: connector.enabled,
      lastError: connector.lastError,
      verifiedOn: connector.lastVerifiedAt ? dayInZone(new Date(connector.lastVerifiedAt), timeZone) : null,
    },
  );
}
