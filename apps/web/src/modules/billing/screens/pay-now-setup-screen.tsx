"use client";

import React from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { PayNowConnection } from "@/modules/integrations";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { BranchUpiSetup } from "../components/payment-setup";

/** Payments & invoices › Pay now setup: the branch's Razorpay account and, until it has one, its UPI ID. */
export default function PayNowSetupScreen() {
  const profile = useBranchProfile();
  const needsUpi = profile.details === "ready" && !profile.upiVpa;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pay now setup"
        subtitle="Set up once, then use Pay now on every payment screen"
        backHref="/billing"
      />
      <div className={needsUpi ? "grid items-start gap-6 @5xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : undefined}>
        <PayNowConnection />
        {needsUpi ? <BranchUpiSetup /> : null}
      </div>
    </div>
  );
}
