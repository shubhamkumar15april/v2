"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { ServerBillingView } from "./billing/server-view";
import { DemoBillingView } from "./billing/demo-view";

export default function BillingScreen() {
  return isDemoMode() ? <DemoBillingView /> : <ServerBillingView />;
}
