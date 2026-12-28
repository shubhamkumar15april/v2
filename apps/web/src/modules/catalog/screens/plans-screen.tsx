"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { DemoPlansView } from "./plans/demo-view";
import { ServerPlansView } from "./plans/server-view";

export default function PlansScreen() {
  return isDemoMode() ? <DemoPlansView /> : <ServerPlansView />;
}
