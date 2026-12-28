"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { DemoBillingView } from "./billing/demo-view";
import { ServerBillingView } from "./billing/server-view";

export default function BillingScreen() {
  return isDemoMode() ? <DemoBillingView /> : <ServerBillingView />;
}
