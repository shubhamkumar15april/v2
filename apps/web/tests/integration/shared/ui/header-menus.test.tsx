// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubMenuLayout } from "../../../support/menu-layout";

const session = vi.hoisted(() => ({
  authenticated: true,
  branchesStatus: "ready",
  branches: [
    { id: "b1", name: "Andheri", isCurrent: true, currency: "INR", closedAt: null },
    { id: "b2", name: "Bandra", isCurrent: false, currency: "INR", closedAt: null },
  ],
  switchBranch: vi.fn(async () => {}),
  createBranch: vi.fn(async () => ({ id: "b3" })),
  refreshBranches: vi.fn(async () => {}),
}));
const theme = vi.hoisted(() => ({ mode: "light", setMode: vi.fn() }));
vi.mock("@/shared/auth/session-context", () => ({ useSession: () => session }));
vi.mock("@/shared/auth/access", () => ({ useCan: () => () => true }));
vi.mock("@/shared/api/use-branch-counts", () => ({ useBranchCounts: () => null, branchCountsLine: () => "INR" }));
vi.mock("@/shared/theme/theme-context", () => ({ useTheme: () => theme }));
vi.mock("@/shared/config/mode", () => ({ isDemoMode: () => false }));

import { AccountMenu } from "@/shared/layout/shell/account-menu";
import { WorkspaceMenu } from "@/shared/layout/shell/workspace-menu";

describe("header menus", () => {
  beforeEach(() => {
    stubMenuLayout();
    session.branchesStatus = "ready";
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const branchMenu = () => {
    render(
      <WorkspaceMenu
        onOpenChange={() => {}}
        workspaceName="Andheri"
        activeMembersCount={42}
        online
        branchSubmitting={false}
        setBranchSubmitting={() => {}}
      />,
    );
    const button = screen.getByRole("button", { name: /Andheri/ });
    button.focus();
    fireEvent.keyDown(button, { key: "Enter" });
    return button;
  };
  const key = (name: string) => fireEvent.keyDown(document.activeElement!, { key: name });

  it("moves through the branches with the arrow keys and by typing a name, and switches with Enter", async () => {
    branchMenu();
    const [first, second] = await screen.findAllByRole("menuitemradio");
    expect(first).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(first).toHaveFocus());
    key("ArrowDown");
    await waitFor(() => expect(second).toHaveFocus());
    key("ArrowUp");
    await waitFor(() => expect(first).toHaveFocus());
    key("b");
    await waitFor(() => expect(second).toHaveFocus());
    key("Enter");
    await waitFor(() => expect(session.switchBranch).toHaveBeenCalledWith("b2"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes with Esc and gives the focus back to its button", async () => {
    const button = branchMenu();
    await screen.findByRole("menu");
    key("Escape");
    await waitFor(() => expect(button).toHaveFocus());
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens the new branch form beside the page, then creates the branch and moves to it", async () => {
    const button = branchMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "New branch" }));
    const name = await screen.findByLabelText("Branch name");
    fireEvent.change(name, { target: { value: " Powai " } });
    fireEvent.click(screen.getByRole("button", { name: "Create and switch" }));
    await waitFor(() => expect(session.switchBranch).toHaveBeenCalledWith("b3"));
    expect(session.createBranch).toHaveBeenCalledWith({ name: "Powai" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("offers to read the branches again when they could not be loaded", async () => {
    session.branchesStatus = "error";
    branchMenu();
    expect(await screen.findByRole("alert")).toHaveTextContent("Your branches could not be loaded.");
    fireEvent.click(screen.getByRole("menuitem", { name: "Try again" }));
    expect(session.refreshBranches).toHaveBeenCalledOnce();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("changes the theme without closing, and signs out", async () => {
    const onSignOut = vi.fn(async () => {});
    render(<AccountMenu onOpenChange={() => {}} initials="AM" name="A" sub="owner" onSignOut={onSignOut} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Account menu" }), { key: "Enter" });
    expect(await screen.findByRole("group", { name: "Color theme" })).toBeInTheDocument();
    const dark = screen.getByRole("menuitemradio", { name: "Dark" });
    dark.focus();
    key("ArrowRight");
    expect(screen.getByRole("menuitemradio", { name: "Light" })).toHaveFocus();
    fireEvent.click(dark);
    expect(theme.setMode).toHaveBeenCalledWith("dark");
    expect(screen.getByRole("menuitem", { name: "My account" })).toHaveAttribute("href", "/my-account");
    fireEvent.click(screen.getByRole("menuitem", { name: "Logout" }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});
