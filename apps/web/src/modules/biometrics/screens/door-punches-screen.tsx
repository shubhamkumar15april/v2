"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { ATTENDANCE_MENU, SecondaryLayout } from "@/shared/navigation";
import { Card, Notice } from "@/shared/ui";
import { useApiRead } from "@/shared/api/use-api-read";
import { isDemoMode } from "@/shared/config/mode";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { Toast } from "@/shared/ui/toast";
import { getBiometricState, punchesWorkspaceUrl, type PunchesWorkspace } from "../api/biometrics";
import { BiometricPunchCard, PUNCH_STEP } from "../components/biometric-punch-card";

/** /attendance/punches: fetch door punches (Owner and Manager) and review the ones that need a decision (whole desk). */
export default function DoorPunchesScreen() {
  const demo = isDemoMode();
  const can = useCan();
  const management = can("devices.read");
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  // Reception may review punches but not read the gateway settings.
  const screen = useScreenRead<PunchesWorkspace>(
    punchesWorkspaceUrl({ status: "needs_review", limit: PUNCH_STEP }),
    "punches",
  );
  const gateway = useApiRead(
    management ? "biometrics/state" : null,
    screen.feed("biometrics", getBiometricState),
    "Could not load the door devices.",
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Door punches"
        subtitle="Entries from the door terminals, and the ones that need a decision"
        backHref="/attendance"
      />
      <SecondaryLayout menu={ATTENDANCE_MENU} basePath="/attendance">
        {demo ? (
          <Card>
            <p className="text-sm text-[var(--color-text-secondary)]">
              Door punches come from real terminals, in server mode only. The demo never pretends that a device is
              connected.
            </p>
          </Card>
        ) : (
          <>
            <Notice tone="error">{error ?? gateway.error}</Notice>
            <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>
            <BiometricPunchCard
              devices={gateway.data?.devices ?? []}
              canFetch={management && Boolean(gateway.data?.connector?.enabled)}
              canAssign={can("devices.manage")}
              firstPage={screen}
              setError={setError}
              setFeedback={setFeedback}
            />
          </>
        )}
      </SecondaryLayout>
    </div>
  );
}
