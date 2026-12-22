import { describe, expect, it } from "vitest";
import { capacityMessage, parseCapacityHeader, sameCapacity } from "@/shared/api/capacity";

describe("capacity header", () => {
  it("parses warnings and locks", () => {
    expect(parseCapacityHeader("warning; reason=database-size")).toEqual({ level: "warning", reason: "database-size" });
    expect(parseCapacityHeader("locked; reason=maintenance")).toEqual({ level: "locked", reason: "maintenance" });
  });

  it("ignores missing or malformed values", () => {
    for (const value of [null, "", "normal", "locked", "locked; reason=<script>", "panic; reason=x"]) {
      expect(parseCapacityHeader(value)).toBeNull();
    }
  });

  it("compares notices and explains them", () => {
    expect(sameCapacity(null, null)).toBe(true);
    expect(sameCapacity({ level: "warning", reason: "connections" }, { level: "locked", reason: "connections" })).toBe(
      false,
    );
    expect(capacityMessage({ level: "locked", reason: "database-size" })).toContain("read-only");
    expect(capacityMessage({ level: "warning", reason: "database-size" })).toContain("running low");
  });
});
