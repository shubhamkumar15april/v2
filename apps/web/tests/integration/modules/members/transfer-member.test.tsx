// @vitest-environment jsdom
// WF-15: the owner's Move to another branch dialog.
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  branches: [] as { id: string; name: string; isCurrent: boolean; closedAt?: string }[],
}));
vi.mock("@/shared/auth/session-context", () => ({ useSession: () => session }));

import { TransferMemberControls } from "@/modules/members/screens/member-detail/transfer-member";

const main = { id: "br_1", name: "Main", isCurrent: true };
const north = { id: "br_2", name: "North", isCurrent: false };
const closed = { id: "br_3", name: "Old Town", isCurrent: false, closedAt: "2026-12-01T00:00:00Z" };

afterEach(cleanup);

describe("Move to another branch", () => {
  it("is not offered while there is no other open branch", () => {
    session.branches = [main, closed];
    const { container } = render(<TransferMemberControls memberName="Meera Rao" onTransfer={vi.fn()} />);
    expect(container.childElementCount).toBe(0);
  });

  it("needs an open branch and a reason before it moves anyone", async () => {
    session.branches = [main, north, closed];
    const onTransfer = vi.fn(async () => undefined);
    render(<TransferMemberControls memberName="Meera Rao" onTransfer={onTransfer} />);
    fireEvent.click(screen.getByRole("button", { name: "Move to another branch" }));
    const dialog = within(screen.getByRole("dialog"));
    const options = dialog.getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Choose a branch", "North"]);
    const confirm = dialog.getByRole("button", { name: "Move member" }) as HTMLButtonElement;
    fireEvent.change(dialog.getByLabelText(/New branch/), { target: { value: "br_2" } });
    fireEvent.change(dialog.getByLabelText(/Reason for moving/), { target: { value: "  " } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText(/Reason for moving/), { target: { value: " Moved house " } });
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(onTransfer).toHaveBeenCalledExactlyOnceWith({ branchId: "br_2", reason: "Moved house" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
