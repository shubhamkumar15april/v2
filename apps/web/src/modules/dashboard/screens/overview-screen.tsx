"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { ServerOverviewView } from "./overview/server-view";
import { DemoOverviewView } from "./overview/demo-view";

export default function OverviewScreen() {
  return isDemoMode() ? <DemoOverviewView /> : <ServerOverviewView />;
}
