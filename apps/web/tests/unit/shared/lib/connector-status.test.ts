import { describe, expect, it } from "vitest";
import { connectorStatus, connectorTone } from "@/shared/lib/connector-status";

describe("connection status (spec §19)", () => {
  const on = { enabled: true, verifiedOn: null, lastError: null };

  it("never calls a connection Connected only because it is switched on", () => {
    expect(connectorStatus(on)).toBe("Configured but not verified");
    expect(connectorTone(connectorStatus(on))).toBe("warning");
    expect(connectorStatus({ ...on, verifiedOn: "2026-12-20" })).toBe("Connected and last verified on 2026-12-20");
  });

  it("shows the failure, dated when the day is known", () => {
    expect(connectorStatus({ ...on, verifiedOn: "2026-12-20", lastError: "HTTP 500" })).toBe("Failed: HTTP 500");
    expect(connectorStatus({ ...on, lastError: "HTTP 500", failedOn: "2026-12-21" })).toBe(
      "Failed on 2026-12-21: HTTP 500",
    );
  });

  it("is Not connected when missing or switched off", () => {
    expect(connectorStatus(undefined)).toBe("Not connected");
    expect(connectorStatus({ enabled: false, verifiedOn: "2026-12-20", lastError: "x" })).toBe("Not connected");
  });
});
