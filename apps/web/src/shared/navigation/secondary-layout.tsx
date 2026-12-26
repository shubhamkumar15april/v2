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
 * A module page with its sub-navigation bar above the content, for pages that don't need badges or a search box
 * (Members' own screen and Settings use `SecondaryNav` directly).
 * The content is a size container: its grids use `@…:` widths, because the space left beside the sidebar says nothing
 * about the size of the window.
 */
export function SecondaryLayout({
  menu,
  basePath,
  tab,
  focused = false,
  children,
}: {
  menu: SecondaryMenu;
  basePath: string;
  /** The page's current `?tab=` value, when the module uses tabs. */
  tab?: string | null;
  /** A form with its own Cancel: the form alone, without the module's bar. */
  focused?: boolean;
  children: React.ReactNode;
}) {
  const audience = useNavAudience();
  return (
    <div className="space-y-5">
      {focused ? null : <SecondaryNav menu={menu} basePath={basePath} audience={audience} tab={tab} />}
      <div className="@container w-full min-w-0 space-y-6">{children}</div>
    </div>
  );
}
