import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "@/server/api/pagination";
import type { Context } from "@/server/api/context";

function makeContext(overrides: { branchId?: string; cursor?: string | null } = {}): Context {
  const query = new URLSearchParams();
  if (overrides.cursor) query.set("cursor", overrides.cursor);
  return {
    query,
    session: {
      sessionId: "sess_test",
      userId: "usr_test",
      email: "owner@example.com",
      displayName: "Owner",
      role: "owner",
      branchId: overrides.branchId ?? "br_main",
      branchIds: ["br_main", "br_north"],
      mustChangePassword: false,
      memberId: null,
      trainerId: null,
      tokenVersion: 1,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    },
  } as unknown as Context;
}

describe("Keyset pagination helpers", () => {
  const originalSecret = process.env.FORGE_APP_SECRET;

  beforeEach(() => {
    process.env.FORGE_APP_SECRET = Buffer.alloc(32, 7).toString("base64url");
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.FORGE_APP_SECRET;
    } else {
      process.env.FORGE_APP_SECRET = originalSecret;
    }
  });

  it("escapes LIKE wildcards and normalizes whitespace in ilikePattern", () => {
    expect(ilikePattern(null)).toBeNull();
    expect(ilikePattern("   ")).toBeNull();
    expect(ilikePattern("  100%_test\\x  ")).toBe("%100\\%\\_test\\\\x%");
  });

  it("slices lookahead rows, emits HMAC-signed cursor, and round-trips cursor state", () => {
    const rows = [
      { id: "inv_1", issueDate: "2026-12-03" },
      { id: "inv_2", issueDate: "2026-12-02" },
      { id: "inv_3", issueDate: "2026-12-01" },
    ];
    const ctx = makeContext();
    const page = finalizeKeysetPage([...rows], 2, ctx, "invoices:outstanding:", (r) => ({
      id: r.id,
      issueDate: r.issueDate,
    }));

    expect(page.items).toHaveLength(2);
    expect(page.items.map((r) => r.id)).toEqual(["inv_1", "inv_2"]);
    expect(page.nextCursor).toBeTruthy();

    const decoded = decodeKeysetCursor<{ id: string; issueDate: string }>(
      makeContext({ cursor: page.nextCursor }),
      "invoices:outstanding:",
    );
    expect(decoded).toEqual({ id: "inv_2", issueDate: "2026-12-02" });
  });

  it("returns null nextCursor when rows do not exceed pageSize", () => {
    const rows = [{ id: "inv_1" }, { id: "inv_2" }];
    const page = finalizeKeysetPage([...rows], 2, makeContext(), "invoices:all:", (r) => ({ id: r.id }));
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
  });

  it("rejects cursors with mismatched filter, mismatched branch, or tampered signature", () => {
    const rows = [{ id: "inv_1" }, { id: "inv_2" }];
    const { nextCursor } = finalizeKeysetPage(
      [...rows],
      1,
      makeContext({ branchId: "br_main" }),
      "invoices:all:",
      (r) => ({
        id: r.id,
      }),
    );
    expect(nextCursor).toBeTruthy();

    expect(() =>
      decodeKeysetCursor(makeContext({ branchId: "br_main", cursor: nextCursor }), "invoices:paid:"),
    ).toThrow(/pagination cursor/i);

    expect(() =>
      decodeKeysetCursor(makeContext({ branchId: "br_north", cursor: nextCursor }), "invoices:all:"),
    ).toThrow(/pagination cursor/i);

    expect(() =>
      decodeKeysetCursor(makeContext({ branchId: "br_main", cursor: `${nextCursor}tamper` }), "invoices:all:"),
    ).toThrow(/pagination cursor/i);
  });
});
