"use client";

import React from "react";
import { DemoSession } from "@/demo/demo-session";
import { isDemoMode } from "@/shared/config/mode";

/**
 * In demo mode, lets a screen without its own demo store show its real layout: the screen is signed in as the role
 * chosen in the demo banner and its reads are answered with sample data (`src/demo/demo-answers.ts`). Nothing is sent
 * and nothing is saved; a write is refused with a message that says so. In the live app it does nothing.
 */
export function DemoData({ children }: { children: React.ReactNode }) {
  return isDemoMode() ? <DemoSession>{children}</DemoSession> : children;
}
