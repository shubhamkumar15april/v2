// @vitest-environment jsdom
// The search dialog lists members as you type, from the member list's own search.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const apiFetch = vi.fn();
const state = vi.hoisted(() => ({ role: "owner" }));
vi.mock("@/shared/auth/session-context", async (original) => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({
    ...(await original<typeof import("@/shared/auth/session-context")>()),
    useSession: () => ({ authenticated: true, user: { id: "u1", role: state.role }, branchId: "b1", apiFetch }),
  });
});

import { DemoStoreProvider } from "@/demo/demo-store";
import { CommandPalette } from "@/shared/layout/shell/command-palette";

function open(role: string) {
  state.role = role;
  const onOpenChange = vi.fn();
  render(
    <DemoStoreProvider>
      <CommandPalette open onOpenChange={onOpenChange} />
    </DemoStoreProvider>,
  );
  return { onOpenChange, box: screen.getByRole("textbox") };
}
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });

describe("search dialog", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;
  beforeEach(() => {
    push.mockReset();
    apiFetch.mockReset();
    apiFetch.mockResolvedValue({
      data: {
        items: [
          {
            id: "m1",
            memberCode: "M-000006",
            displayName: "Neha Kapoor",
            phone: null,
            accessStatus: "active",
            version: 1,
          },
        ],
        nextCursor: null,
      },
      etag: null,
    });
    window.sessionStorage.clear();
  });
  afterEach(() => {
    cleanup();
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_FORGE_MODE;
    else process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("asks once typing pauses, then opens the first member on Enter", async () => {
    const { box } = open("reception");
    type(box, "n");
    type(box, "ne");
    type(box, "neha");
    const members = await screen.findByRole("list", { name: "Members" });
    expect(within(members).getByRole("link", { name: /Neha Kapoor/ })).toHaveAttribute("href", "/members/view?id=m1");
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch.mock.calls[0]![0]).toBe("/api/v1/members?q=neha&limit=5");
    await waitFor(() => expect(screen.queryByText(/Searching members/)).toBeNull());
    fireEvent.submit(box.closest("form")!);
    expect(push).toHaveBeenCalledWith("/members/view?id=m1");
  });

  it("still opens the page whose name was typed", async () => {
    const { box } = open("owner");
    type(box, "renewals");
    fireEvent.submit(box.closest("form")!);
    expect(push).toHaveBeenCalledWith("/renewals");
  });

  it("goes to the member list when Enter comes before the answer", () => {
    const { box } = open("reception");
    type(box, "neha");
    fireEvent.submit(box.closest("form")!);
    expect(push).toHaveBeenCalledWith("/members?q=neha");
  });

  it("asks nothing for a member", async () => {
    const { box } = open("member");
    type(box, "neha");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("uses the demo's own records in the demo", async () => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    const { box } = open("owner");
    type(box, "neha");
    expect(await screen.findByRole("link", { name: /Neha Kapoor/ })).toHaveAttribute("href", "/members/view?id=m_06");
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
