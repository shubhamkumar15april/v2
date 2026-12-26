import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  defaultRateLimits,
  rateClassOf,
  ratePolicy,
  requestClass,
  tenantUnits,
  yieldsToTenant,
} from "@/server/api/rate-policy";
import { burstThrottle, clearBurstThrottle } from "@/server/features/identity/credentials";

describe("request limits", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    clearBurstThrottle();
  });

  it("puts operations in classes", () => {
    const of = (method: string, path: string, access: unknown = "session") => rateClassOf({ method, path, access });
    expect(of("POST", "/auth/login", "public")).toBe("authentication");
    expect(of("POST", "/auth/logout")).toBe("write");
    expect(of("POST", "/webhooks/payments/{branchId}", "public")).toBe("webhook");
    expect(of("POST", "/payments")).toBe("payment");
    expect(of("GET", "/reports/{name}")).toBe("export");
    expect(of("GET", "/members")).toBe("read");
    expect(of("GET", "/health", "public")).toBe("none");
  });

  it("counts a read with a search text as a search", () => {
    expect(requestClass("read", new URLSearchParams("q=asha"))).toBe("search");
    expect(requestClass("read", new URLSearchParams("q=%20"))).toBe("read");
    expect(requestClass("export", new URLSearchParams("q=asha"))).toBe("export");
  });

  it("changes single limits from the environment and ignores what it cannot read", () => {
    expect(ratePolicy()).toEqual(defaultRateLimits);
    vi.stubEnv("FORGE_RATE_LIMITS", "read=240, write=0,payment=ten,unknown=5,tenant=12000,toString=3,export=-1");
    expect(ratePolicy()).toEqual({ ...defaultRateLimits, read: 240, tenant: 12000 });
  });

  it("never makes writes or payments wait for the branch's share, but counts them", () => {
    expect(["read", "search", "export"].every((c) => yieldsToTenant(c as "read"))).toBe(true);
    expect(["write", "payment", "authentication"].some((c) => yieldsToTenant(c as "write"))).toBe(false);
    expect(tenantUnits("payment")).toBeGreaterThan(0);
  });

  it("counts a request for what it costs", () => {
    expect(burstThrottle("t", 40, 60_000, 20).allowed).toBe(true);
    expect(burstThrottle("t", 40, 60_000, 20).allowed).toBe(true);
    expect(burstThrottle("t", 40, 60_000, 1)).toMatchObject({ allowed: false });
  });

  it("keeps the newest counts when a flood of addresses fills the memory", () => {
    for (let i = 0; i < 10_001; i++) burstThrottle(`flood:${i}`, 1);
    burstThrottle("newest", 1);
    burstThrottle("one more", 1);
    expect(burstThrottle("newest", 1).allowed).toBe(false);
  });
});
