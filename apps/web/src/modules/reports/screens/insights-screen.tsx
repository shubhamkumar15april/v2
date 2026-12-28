"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { DemoInsightsView } from "./insights/demo-view";
import { ServerInsightsView } from "./insights/server-view";

export default function InsightsScreen() {
  return isDemoMode() ? <DemoInsightsView /> : <ServerInsightsView />;
}
