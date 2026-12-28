// Lock timeouts, deadlocks and stopped statements mean "busy", not "broken": 503 that says to try again, never a 500.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { problemFor } from "@/server/api/dispatch";

describe("problemFor", () => {
  it.each(["53300", "55P03", "57014", "40P01", "40001"])("answers SQLSTATE %s with a retryable 503", (code) => {
    const problem = problemFor(Object.assign(new Error("secret table name"), { code }), false);
    expect(problem).toMatchObject({
      status: 503,
      code: "service-unavailable",
      message: "Forge is busy right now. Please try again in a moment.",
    });
  });

  it("does the same when the driver stopped waiting", () => {
    expect(problemFor(new Error("Query read timeout"), false).status).toBe(503);
  });

  it("still answers an unknown failure with 500", () => {
    expect(problemFor(Object.assign(new Error("x"), { code: "42P01" }), false).status).toBe(500);
  });
});
