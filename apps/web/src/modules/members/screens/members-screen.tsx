"use client";

import React, { Suspense } from "react";
import { isDemoMode } from "@/shared/config/mode";
import { DemoMembersContent } from "./members/demo-view";
import { ServerMembersContent } from "./members/server-view";

export default function MembersScreen() {
  const demo = isDemoMode();
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading members...</p>}>
      {demo ? <DemoMembersContent /> : <ServerMembersContent />}
    </Suspense>
  );
}
