import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "@/server/api/pagination";
import type { Context } from "@/server/api/context";
import { DemoStoreProvider } from "@/demo/demo-store";
import { SessionProvider } from "@/shared/auth/session-context";
import { MemberCombobox } from "@/modules/members/components/member-combobox";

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
    const { nextCursor } = finalizeKeysetPage([...rows], 1, makeContext({ branchId: "br_main" }), "invoices:all:", (r) => ({
      id: r.id,
    }));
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

describe("MemberCombobox component", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("filters localOptions, supports selection by click and keyboard, and clears selection", () => {
    const onChange = vi.fn();
    const options = [
      { id: "m_01", displayName: "Aarav Sharma", memberCode: "FG-0001", phone: "9800011111" },
      { id: "m_02", displayName: "Priya Nair", memberCode: "FG-0002", phone: "9800022222" },
    ];

    function Harness() {
      const [val, setVal] = React.useState("");
      return (
        <SessionProvider>
          <DemoStoreProvider>
            <MemberCombobox
              id="test-member-cb"
              label="Member"
              value={val}
              onChange={(nextId, opt) => {
                setVal(nextId);
                onChange(nextId, opt);
              }}
              localOptions={options}
            />
          </DemoStoreProvider>
        </SessionProvider>
      );
    }

    render(<Harness />);
    const input = screen.getByLabelText("Member");
    expect(input).toHaveAttribute("role", "combobox");

    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Priya" } });
    expect(screen.queryByText("Aarav Sharma")).not.toBeInTheDocument();
    expect(screen.getByText("Priya Nair")).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("m_02", options[1]);
    expect(input).toHaveValue("Priya Nair (FG-0002)");

    const clearBtn = screen.getByRole("button", { name: "Clear" });
    fireEvent.click(clearBtn);
    expect(onChange).toHaveBeenCalledWith("", null);
    expect(input).toHaveValue("");
  });
});
