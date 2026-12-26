"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { DemoCounterView } from "./counter/demo-view";
import { ServerCounterView } from "./counter/server-view";

/** Counter sales (/billing/counter): the server or demo view of the same screen. */
export default function CounterScreen() {
  return isDemoMode() ? <DemoCounterView /> : <ServerCounterView />;
}
