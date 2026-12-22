"use client";

import React from "react";
import { useOptionalSession } from "../auth/session-context";
import { useOptionalDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "../config/mode";
import type { SecondaryMenu } from "./nav-config";
import type { NavAudience } from "./nav-model";
import { SecondaryNav } from "./secondary-nav";

/** The signed-in (or demo) role and mode, as the navigation model needs them. No role outside the providers. */
export function useNavAudience(): NavAudience {
  const demo = isDemoMode();
  const session = useOptionalSession();
  const store = useOptionalDemoStore();
  return { role: demo ? (store?.state.activeRole ?? null) : (session?.user?.role ?? null), demo };
}

/**
 * A module page with its secondary sidebar beside the content, for pages that don't need tabs, badges or a
 * controlled filter (Members' own screen and Settings use `SecondaryNav` directly).
 */
export function SecondaryLayout({
  menu,
  basePath,
  filterLabel,
  children,
}: {
  menu: SecondaryMenu;
  basePath: string;
  filterLabel?: string;
  children: React.ReactNode;
}) {
  const audience = useNavAudience();
  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      <SecondaryNav menu={menu} basePath={basePath} audience={audience} filterLabel={filterLabel} />
      <div className="w-full min-w-0 flex-1 space-y-6">{children}</div>
    </div>
  );
}
