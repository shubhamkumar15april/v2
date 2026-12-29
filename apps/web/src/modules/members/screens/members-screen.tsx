"use client";

import React, { Suspense } from "react";
import { isDemoMode } from "@/shared/config/mode";
import { PageSkeleton } from "@/shared/ui/skeleton";
import { DemoMembersContent } from "./members/demo-view";
import { ServerMembersContent } from "./members/server-view";

export default function MembersScreen() {
  return (
    <Suspense fallback={<PageSkeleton label="members" />}>
      {isDemoMode() ? <DemoMembersContent /> : <ServerMembersContent />}
    </Suspense>
  );
}
