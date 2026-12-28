// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/auth/session-context", () => ({
  useSession: () => ({ branches: [], branchTimeZone: "Asia/Kolkata" }),
}));
vi.mock("@/demo/demo-store", () => ({
  useDemoStore: () => ({ state: { branch: { timeZone: "UTC" } } }),
}));
vi.mock("@/shared/config/mode", async (original) => ({
  ...(await original<object>()),
  isDemoMode: () => false,
}));

import { useBranchToday } from "@/shared/lib/use-branch-time-zone";

// Architecture review AR-02: date fields that default to "today" used the UTC day.
describe("branch today", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is the branch's calendar day, not the UTC day", () => {
    vi.useFakeTimers({ now: new Date("2026-12-22T20:15:00Z"), toFake: ["Date"] });
    // 01:45 on 23 December in Asia/Kolkata, still 22 December in UTC.
    const { result } = renderHook(() => useBranchToday());
    expect(result.current).toBe("2026-12-23");
    expect(new Date().toISOString().slice(0, 10)).toBe("2026-12-22");
  });

  it("is never computed from the UTC day in screens or components", () => {
    const root = path.resolve(__dirname, "../../../../src/modules");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (
          /\.(ts|tsx)$/.test(name) &&
          /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/.test(readFileSync(full, "utf8"))
        )
          offenders.push(path.relative(root, full));
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
