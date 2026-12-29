"use client";

import React from "react";
import { useApiRead } from "@/shared/api/use-api-read";
import { DemoData } from "@/shared/auth/demo-data";
import { useSession } from "@/shared/auth/session-context";
import { ReadSection } from "@/shared/ui/read-section";
import { SkeletonCards } from "@/shared/ui/skeleton";
import { getAccount } from "../api/account";
import { ActivityCard } from "./activity-card";
import { AccountDetailsCard } from "./account-details-card";
import { AccountSecurityPanels } from "./account-security-panels";
import { DevicesCard } from "./devices-card";

function Panels() {
  const { mustChangePassword, refreshSession } = useSession();
  // Until a temporary password is replaced, the server answers nothing but the password change.
  const read = useApiRead(mustChangePassword ? null : "my-account", getAccount, "Your account could not be loaded.");
  return (
    <div className="space-y-6">
      {mustChangePassword ? null : (
        <ReadSection
          read={read}
          label="your account"
          placeholder={<SkeletonCards label="your account" cards={2} lines={5} className="@3xl:grid-cols-2" />}
          placeholderClassName="min-h-60"
        >
          {(account) => (
            <div className="grid items-start gap-6 @3xl:grid-cols-2">
              <AccountDetailsCard
                account={account}
                onSaved={async () => {
                  await Promise.all([read.reload(), refreshSession()]);
                }}
              />
              <DevicesCard sessions={account.sessions} onEnded={read.reload} />
              <ActivityCard activity={account.activity} />
            </div>
          )}
        </ReadSection>
      )}
      <AccountSecurityPanels signOut={mustChangePassword} twoStepRequired={read.data?.twoStepRequired} />
    </div>
  );
}

/** Everything about the signed-in person's own account. */
export function MyAccountPanels() {
  return (
    <DemoData>
      <Panels />
    </DemoData>
  );
}
