"use client";

import React from "react";
import { DemoMemberDetailView } from "./member-detail/demo-view";
import { ServerMemberDetailView } from "./member-detail/server-view";
import { isDemoMode } from "@/shared/config/mode";
import { WithQueryId } from "@/shared/routing/query-id";
import { PageSkeleton } from "@/shared/ui/skeleton";

export default function MemberDetailScreen() {
  return (
    <WithQueryId fallback={<PageSkeleton label="member profile" />}>
      {(id) => (isDemoMode() ? <DemoMemberDetailView id={id} /> : <ServerMemberDetailView id={id} />)}
    </WithQueryId>
  );
}
