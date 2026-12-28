// The check that keeps src/server in layers (scripts/check-server-layers.mjs) has to notice what it is there for.
import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain script without types
import { layerProblems } from "../../../scripts/check-server-layers.mjs";

const problems = (files: Record<string, string[]>): string[] => layerProblems(new Map(Object.entries(files)));

describe("server layers", () => {
  it("accepts imports that point down, and the request helpers", () => {
    expect(
      problems({
        "api/registry": ["features/members"],
        "features/members": ["services/audit", "api/context"],
        "services/audit": ["platform/postgres", "api/context"],
        "platform/postgres": ["domain/problem"],
        "domain/problem": [],
        "api/context": ["domain/problem"],
      }),
    ).toEqual([]);
  });

  it("names an import that points up", () => {
    expect(problems({ "services/audit": ["features/members"] })).toEqual([
      "services/audit must not import features/members",
    ]);
    expect(problems({ "platform/postgres": ["api/context"] })).toEqual([
      "platform/postgres must not import api/context",
    ]);
    expect(problems({ "features/members": ["api/dispatch"] })).toEqual([
      "features/members must not import api/dispatch",
    ]);
  });

  it("names a circle", () => {
    expect(problems({ "features/a": ["features/b"], "features/b": ["features/a"] })).toEqual([
      "circular import: features/a -> features/b -> features/a",
    ]);
  });
});
