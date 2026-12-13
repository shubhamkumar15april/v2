"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { ServerInsightsView } from "./insights/server-view";
import { DemoInsightsView } from "./insights/demo-view";

export default function InsightsScreen() {
  return isDemoMode() ? <DemoInsightsView /> : <ServerInsightsView />;
}
