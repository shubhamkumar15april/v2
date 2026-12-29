"use client";

import React from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { MyAccountPanels } from "../components/my-account-panels";
import { useSession } from "@/shared/auth/session-context";

export default function MyAccountScreen() {
  const { mustChangePassword, twoStepSetupRequired } = useSession();

  return (
    <div className="space-y-6">
      <PageHeader title="My account" subtitle="Your details, devices, password and two-step sign-in" />

      {mustChangePassword ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]"
        >
          <p className="font-semibold">Temporary password change required</p>
          <p className="mt-1 text-xs">
            You must set a new password (12+ characters) before accessing other Forge screens.
          </p>
        </div>
      ) : null}

      {twoStepSetupRequired && !mustChangePassword ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]"
        >
          <p className="font-semibold">Set up two-step sign-in to go on</p>
          <p className="mt-1 text-xs">
            Your organization asks for it in your role. Use the Two-step sign-in card below; the rest of Forge opens as
            soon as it is on.
          </p>
        </div>
      ) : null}

      <MyAccountPanels />
    </div>
  );
}
