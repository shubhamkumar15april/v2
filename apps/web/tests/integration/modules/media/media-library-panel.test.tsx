// @vitest-environment jsdom
// Settings → Integrations: the legacy BFF has no Media routes, so GET /media/library answers 404. The panel shows a
// plain "not available" notice (no error, no settings form, no "Not configured" status).
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiProblemError } from "@/shared/api/client";

let answer: () => Promise<unknown> = async () => ({ data: {} });
const apiFetch = vi.fn(async () => answer());

vi.mock("@/shared/config/mode", () => ({ isDemoMode: () => false }));
vi.mock("@/shared/auth/session-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/auth/session-context")>()),
  useSession: () => ({ user: { role: "owner" }, authenticated: true, apiFetch }),
}));

import { MediaLibraryPanel } from "@/modules/media/components/media-library-panel";

afterEach(() => cleanup());

describe("MediaLibraryPanel", () => {
  it("shows a notice instead of an error when the server has no media routes", async () => {
    answer = async () => {
      throw new ApiProblemError(404, { status: 404, title: "Not Found", detail: "API operation could not be found." });
    };
    render(<MediaLibraryPanel />);
    expect(screen.queryByLabelText("Library ID")).toBeNull();
    expect(await screen.findByText("The video library is not available on this server yet.")).toBeTruthy();
    expect(screen.getByText("Not available")).toBeTruthy();
    expect(screen.queryByText("Not configured")).toBeNull();
    expect(screen.queryByText("API operation could not be found.")).toBeNull();
    expect(screen.queryByLabelText("Library ID")).toBeNull();
  });

  it("shows the settings form once the library loads", async () => {
    answer = async () => ({ data: { configured: false, enabled: false, libraryId: null, cdnHostname: null } });
    render(<MediaLibraryPanel />);
    expect(await screen.findByLabelText("Library ID")).toBeTruthy();
    expect(screen.getByText("Not configured")).toBeTruthy();
  });
});
