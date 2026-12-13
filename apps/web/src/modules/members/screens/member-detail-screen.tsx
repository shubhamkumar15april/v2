"use client";

import React, { Suspense, use } from "react";
import { DemoMemberDetailView } from "../components/member-detail-demo";
import { ServerMemberDetailView } from "../components/member-detail-server";
import { isDemoMode } from "@/shared/config/mode";

export default function MemberDetailScreen({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading member profile...</p>}>
      {isDemoMode() ? <DemoMemberDetailView id={id} /> : <ServerMemberDetailView id={id} />}
    </Suspense>
  );
}
