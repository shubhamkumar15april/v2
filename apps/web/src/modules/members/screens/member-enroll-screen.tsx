"use client";

import React, { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { MemberEnrollReceiptPanel } from "../components/panels/enroll-receipt-panel";

function MemberEnrollContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const memberId = searchParams.get("memberId") ?? "";
  return (
    <div className="space-y-5">
      <PageHeader title="Enroll member" backHref="/members" />
      <MemberEnrollReceiptPanel
        initialMemberId={memberId}
        onOpenAccount={(id) => router.push(`/members/view?id=${encodeURIComponent(id)}`)}
      />
    </div>
  );
}

/** /enroll: enroll an existing member, take the fee and print the invoice and receipt (AC-001). */
export default function MemberEnrollScreen() {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading enrollment...</p>}>
      <MemberEnrollContent />
    </Suspense>
  );
}
