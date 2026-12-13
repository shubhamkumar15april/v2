"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { ServerClassesView } from "./classes/server-view";
import { DemoClassesView } from "./classes/demo-view";

export default function ClassesScreen() {
  return isDemoMode() ? <DemoClassesView /> : <ServerClassesView />;
}
