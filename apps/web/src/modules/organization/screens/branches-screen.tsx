"use client";

import React, { Suspense } from "react";
import { isDemoMode } from "@/shared/config/mode";
import { PageSkeleton } from "@/shared/ui/skeleton";
import { DemoBranchesView } from "./branches/demo-view";
import { ServerBranchesView } from "./branches/server-view";

export default function BranchesScreen() {
  return (
    <Suspense fallback={<PageSkeleton label="branches" />}>
      {isDemoMode() ? <DemoBranchesView /> : <ServerBranchesView />}
    </Suspense>
  );
}
