import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { isNonPublicIp, parseIpv6 } from "@/server/platform/outbound-security";

// Same table as OutboundGuardTests in apps/api (Forge.UnitTests/Infrastructure/SecurityHardeningTests.cs).
const blocked = [
  "::",
  "::1",
  "0:0:0:0:0:0:0:1",
  "::127.0.0.1",
  "::ffff:10.0.0.1",
  "::ffff:7f00:1",
  "fe80::1",
  "fe81::1",
  "fe8f::1",
  "febf::1",
  "fec0::1",
  "feff::1",
  "fc00::1",
  "fd12:3456::1",
  "ff02::1",
  "64:ff9b::a9fe:a9fe",
  "64:ff9b::169.254.169.254",
  "64:ff9b:1::8.8.8.8",
  "2002:a9fe:a9fe::1",
  "2002:7f00:1::",
  "2001::1",
  "2001:0:4136:e378::1",
  "2001:db8::1",
  "3fff::1",
  "100::1",
  "1:2:3",
  "::g",
  "1::2::3",
];
const allowed = [
  "2606:4700::1111",
  "2a00:1450:4001:80b::200e",
  "64:ff9b::8.8.8.8",
  "2002:808:808::1",
  "::ffff:8.8.8.8",
];

describe("SSRF guard: IPv6 classification", () => {
  it.each(blocked)("blocks %s", (host) => {
    expect(isNonPublicIp(host)).toBe(true);
    expect(isNonPublicIp(`[${host}]`)).toBe(true);
  });

  it.each(allowed)("allows public %s", (host) => {
    expect(isNonPublicIp(host)).toBe(false);
  });

  it("parses compressed, full and dotted-tail forms", () => {
    expect(parseIpv6("::1")).toEqual([...Array<number>(15).fill(0), 1]);
    expect(parseIpv6("1:2:3:4:5:6:7:8")?.length).toBe(16);
    expect(parseIpv6("::ffff:1.2.3.4")?.slice(10)).toEqual([0xff, 0xff, 1, 2, 3, 4]);
    expect(parseIpv6("1:2:3:4:5:6:7:8:9")).toBeNull();
    expect(parseIpv6("12345::1")).toBeNull();
  });
});
