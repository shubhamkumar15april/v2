"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { ServerRenewalsView } from "./renewals/server-view";
import { DemoRenewalsView } from "./renewals/demo-view";

export default function RenewalsScreen() {
  return isDemoMode() ? <DemoRenewalsView /> : <ServerRenewalsView />;
}
