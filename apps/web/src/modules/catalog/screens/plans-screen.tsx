"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { ServerPlansView } from "./plans/server-view";
import { DemoPlansView } from "./plans/demo-view";

export default function PlansScreen() {
  return isDemoMode() ? <DemoPlansView /> : <ServerPlansView />;
}
