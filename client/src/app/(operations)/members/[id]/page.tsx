"use client";

import React, { Suspense, use } from "react";
import { DemoMemberDetailView } from "@/components/members/member-detail-demo";
import { ServerMemberDetailView } from "@/components/members/member-detail-server";
import { isDemoMode } from "@/lib/data/mode";

export default function MemberDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading member profile...</p>}>
      {isDemoMode() ? <DemoMemberDetailView id={id} /> : <ServerMemberDetailView id={id} />}
    </Suspense>
  );
}
