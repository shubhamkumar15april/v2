"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { DemoOverviewView } from "./overview/demo-view";
import { ServerOverviewView } from "./overview/server-view";

export default function OverviewScreen() {
  return isDemoMode() ? <DemoOverviewView /> : <ServerOverviewView />;
}
