"use client";

import type { ReactNode } from "react";
import { isDemoMode } from "@/shared/config/mode";
import { NO_DEMO_STORE } from "@/shared/config/no-demo-store";
import { DemoStoreContext } from "./demo-store/context";
import LiveDemoStore from "./demo-store/live-store";

export { useDemoStore, useOptionalDemoStore } from "./demo-store/context";
export type { DemoActionResult, DemoReminderResult } from "./demo-store/context";

/** The demo's records. A live build has `shared/config/no-demo-store.ts` in place of this file (next.config.ts). */
export function DemoStoreProvider({ children }: { children: ReactNode }) {
  if (isDemoMode()) return <LiveDemoStore>{children}</LiveDemoStore>;
  return <DemoStoreContext.Provider value={NO_DEMO_STORE}>{children}</DemoStoreContext.Provider>;
}
