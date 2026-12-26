"use client";

import React, { Suspense } from "react";
import { isDemoMode } from "@/shared/config/mode";
import { DemoBranchesView } from "./branches/demo-view";
import { ServerBranchesView } from "./branches/server-view";

export default function BranchesScreen() {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading…</p>}>
      {isDemoMode() ? <DemoBranchesView /> : <ServerBranchesView />}
    </Suspense>
  );
}
