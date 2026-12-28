"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { DemoAttendanceView } from "./attendance/demo-view";
import { ServerAttendanceView } from "./attendance/server-view";

export default function AttendanceScreen() {
  return isDemoMode() ? <DemoAttendanceView /> : <ServerAttendanceView />;
}
