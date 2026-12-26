"use client";

import React from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { ATTENDANCE_MENU, SecondaryLayout } from "@/shared/navigation";
import { BiometricSettingsPanel } from "../components/biometric-settings-panel";

/** Attendance › Biometric devices: connecting the terminals and member access. */
export default function BiometricDevicesScreen() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Biometric devices"
        subtitle="Connect the attendance terminals and give members access"
        backHref="/attendance"
      />
      <SecondaryLayout menu={ATTENDANCE_MENU} basePath="/attendance">
        <BiometricSettingsPanel />
      </SecondaryLayout>
    </div>
  );
}
