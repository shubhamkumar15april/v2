"use client";

import { useMemo } from "react";
import type { Permission } from "@/generated/permissions";
import { useOptionalDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "../config/mode";
import { useOptionalSession } from "./session-context";

/** Answers whether the signed-in person may do something in the branch that is open. */
export type Can = (permission: Permission) => boolean;

/** The answer for a list of permissions, as the session or the demo role carries them. */
export const canFrom = (permissions: Iterable<string>): Can => {
  const held = new Set<string>(permissions);
  return (permission) => held.has(permission);
};

const NOTHING: readonly string[] = [];

/**
 * What screens and menus show or leave out. It only hides what the server would refuse: every request is checked
 * there again. Nothing is allowed outside the providers or before the session is known.
 */
export function useCan(): Can {
  const session = useOptionalSession();
  const store = useOptionalDemoStore();
  const permissions = isDemoMode() ? store?.permissions : session?.user?.permissions;
  return useMemo(() => canFrom(permissions ?? NOTHING), [permissions]);
}

/** Trainers' and members' own pages are their whole app: they start in the portal, everybody else at the Gym desk. */
export const startsInPortal = (can: Can) => can("portal.use") && !can("desk.view");
