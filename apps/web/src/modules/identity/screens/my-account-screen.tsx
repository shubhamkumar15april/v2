"use client";

import React from "react";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { Button } from "@/shared/ui/button";
import { AccountSecurityPanels } from "../components/account-security-panels";
import { useSession } from "@/shared/auth/session-context";

export default function MyAccountScreen() {
  const { mustChangePassword } = useSession();

  return (
    <div className="space-y-5">
      <PageHeader
        title="My account"
        subtitle="Manage your session, password, and Owner TOTP MFA"
        actions={
          !mustChangePassword ? (
            <Button asChild variant="secondary">
              <Link href="/settings">Open All Settings →</Link>
            </Button>
          ) : undefined
        }
      />

      {mustChangePassword ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning-bg)] p-4 text-sm text-[var(--color-warning-text)]"
        >
          <p className="font-semibold">Temporary password change required</p>
          <p className="mt-1 text-xs">
            You must set a new password (12+ characters) before accessing other Forge screens.
          </p>
        </div>
      ) : null}

      <AccountSecurityPanels />
    </div>
  );
}
