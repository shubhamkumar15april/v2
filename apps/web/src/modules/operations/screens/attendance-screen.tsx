"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { ServerAttendanceView } from "./attendance/server-view";
import { DemoAttendanceView } from "./attendance/demo-view";

export default function AttendanceScreen() {
  return isDemoMode() ? <DemoAttendanceView /> : <ServerAttendanceView />;
}
