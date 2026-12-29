// @vitest-environment jsdom
// Classes: the legacy BFF has no Media routes, so GET /media/library answers 404. There is nothing to set up then, so
// the panel shows nothing at all (no error, no settings form, no "Not configured" status).
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiProblemError } from "@/shared/api/client";

let answer: () => Promise<unknown> = async () => ({ data: {} });
const apiFetch = vi.fn(async () => answer());

vi.mock("@/shared/config/mode", async (original) => ({
  ...(await original<object>()),
  isDemoMode: () => false,
}));
vi.mock("@/shared/auth/session-context", async (importOriginal) => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({
    ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
    useSession: () => ({ user: { role: "owner" }, authenticated: true, apiFetch }),
  });
});

import { MediaLibraryPanel } from "@/modules/media/components/media-library-panel";

afterEach(() => cleanup());

describe("MediaLibraryPanel", () => {
  it("shows nothing when the server has no media routes", async () => {
    answer = async () => {
      throw new ApiProblemError(404, { status: 404, title: "Not Found", detail: "API operation could not be found." });
    };
    const { container } = render(<MediaLibraryPanel />);
    await act(async () => {});
    expect(apiFetch).toHaveBeenCalled();
    expect(container.innerHTML).toBe("");
  });

  it("shows the settings form once the library loads", async () => {
    answer = async () => ({ data: { configured: false, enabled: false, libraryId: null, cdnHostname: null } });
    render(<MediaLibraryPanel />);
    expect(await screen.findByLabelText("Library ID")).toBeTruthy();
    expect(screen.getByText("Not configured")).toBeTruthy();
  });
});
