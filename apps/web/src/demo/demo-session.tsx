"use client";

import React, { useMemo, useState } from "react";
import { SessionContext, useSession, type ApiFetch, type ApiFetchOptions } from "@/shared/auth/session-context";
import { useDemoStore } from "./demo-store";

/** Signs the screen in as the role of the demo banner and answers its reads with sample data. */
export function DemoSession({ children }: { children: React.ReactNode }) {
  const session = useSession();
  const { state, permissions, roleName } = useDemoStore();
  const { activeRole, branch } = state;
  const role = activeRole === "org_head" ? "owner" : activeRole;
  const [download, setDownload] = useState(false);

  const value = useMemo(() => {
    const apiFetch = (async (path: string, options: ApiFetchOptions = {}) => {
      const { demoAnswer } = await import("./demo-answers");
      return {
        data: demoAnswer(path, options.method ?? "GET", role, state),
        etag: null,
      };
    }) as ApiFetch;
    const user: NonNullable<typeof session.user> = {
      id: `demo_${activeRole}`,
      displayName: `Demo ${roleName}`,
      role,
      permissions: [...permissions],
      roles: [{ key: activeRole, name: roleName }],
    };
    return {
      ...session,
      loading: false,
      authenticated: true,
      user,
      branches: [
        {
          ...branch,
          defaultCountryCode: "IN",
          financialYearStartMonth: 4,
          isDefault: true,
          isCurrent: true,
        },
      ],
      branchId: branch.id,
      branchName: branch.name,
      branchCurrency: branch.currency,
      branchTimeZone: branch.timeZone,
      apiFetch,
      peekFetch: undefined,
    };
  }, [session, role, activeRole, roleName, permissions, branch, state]);

  // A download link would ask the server, which the demo does not have.
  const stopDownload = (event: React.MouseEvent) => {
    const link = (event.target as Element).closest("a[download]");
    if (!link?.getAttribute("href")?.startsWith("/api/")) return;
    event.preventDefault();
    setDownload(true);
  };

  return (
    <SessionContext.Provider value={value}>
      {/* Another role is another person signed in: the screen opens again, with that role's answers. */}
      <div key={activeRole} onClickCapture={stopDownload}>
        {download ? (
          <p role="status" className="mb-4 text-sm font-medium text-[var(--color-warning-text)]">
            Files can&apos;t be downloaded in the demo.
          </p>
        ) : null}
        {children}
      </div>
    </SessionContext.Provider>
  );
}
