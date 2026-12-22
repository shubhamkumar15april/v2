"use client";

import React from "react";
import { DemoMemberDetailView } from "./member-detail/demo-view";
import { ServerMemberDetailView } from "./member-detail/server-view";
import { isDemoMode } from "@/shared/config/mode";
import { WithQueryId } from "@/shared/routing/query-id";

export default function MemberDetailScreen() {
  return (
    <WithQueryId fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading member profile...</p>}>
      {(id) => (isDemoMode() ? <DemoMemberDetailView id={id} /> : <ServerMemberDetailView id={id} />)}
    </WithQueryId>
  );
}
