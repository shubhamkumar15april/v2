"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { DemoRenewalsView } from "./renewals/demo-view";
import { ServerRenewalsView } from "./renewals/server-view";

export default function RenewalsScreen() {
  return isDemoMode() ? <DemoRenewalsView /> : <ServerRenewalsView />;
}
