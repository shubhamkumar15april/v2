"use client";

import React from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { PayNowConnection } from "@/modules/integrations";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { BranchUpiSetup } from "../components/payment-setup";

/** Payments & invoices › Pay now setup: the branch's Razorpay account and, until it has one, its UPI ID. */
export default function PayNowSetupScreen() {
  const profile = useBranchProfile();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Pay now setup"
        subtitle="Set up once, then use Pay now on every payment screen"
        backHref="/billing"
      />
      <PayNowConnection />
      {profile.details === "ready" && !profile.upiVpa ? <BranchUpiSetup /> : null}
    </div>
  );
}
