import { describe, expect, it } from "vitest";
import { overrideReasonProblem } from "@/modules/operations/lib/override-reason";

describe("overrideReasonProblem", () => {
  const message = "Reason is required and must be at most 300 characters.";

  it("matches the server's rule: trimmed, not empty, at most 300 characters", () => {
    expect(overrideReasonProblem("")).toBe(message);
    expect(overrideReasonProblem("   ")).toBe(message);
    expect(overrideReasonProblem("x".repeat(301))).toBe(message);
    expect(overrideReasonProblem(`  ${"x".repeat(300)}  `)).toBeNull();
    expect(overrideReasonProblem("Paid cash, renewal pending")).toBeNull();
  });
});
