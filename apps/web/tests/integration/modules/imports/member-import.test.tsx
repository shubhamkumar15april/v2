// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/shared/config/mode", async (original) => ({
  ...(await original<object>()),
  isDemoMode: () => false,
}));
vi.mock("@/shared/navigation", () => ({
  MEMBERS_MENU: {},
  SecondaryLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/shared/layout/page-header", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/shared/auth/session-context", async () => {
  const { withPermissions } = await import("../../../support/permissions");
  return withPermissions({
    ApiProblemError: class extends Error {},
    useSession: () => ({
      user: { role: "owner" },
      online: true,
      branchId: "br_1",
      getCsrfToken: () => "t",
      apiFetch: vi.fn(),
    }),
  });
});

import { MemberImportScreen } from "@/modules/imports";

const answer = {
  previewId: "p",
  totalRows: 2,
  validRowCount: 1,
  errorCount: 1,
  errors: [{ rowNumber: 3, reason: "Provide an email." }],
};
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
  async () => new Response(JSON.stringify(answer)),
);

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const choose = (text: string) =>
  fireEvent.change(document.querySelector("#csv-file") as HTMLInputElement, {
    target: { files: [new File([text], "members.csv", { type: "text/csv" })] },
  });
const check = () => fireEvent.click(screen.getByRole("button", { name: "Check the rows" }));
const sent = () => String(fetchMock.mock.calls.at(-1)?.[1].body);

it("matches a gym's own columns, shows the rows, and sends them in the import's columns", async () => {
  render(<MemberImportScreen />);
  choose("Name,Mobile,Email,Plan\nAsha Rao,9876500001,asha@example.com,Gold\nKabir Shah,9876500002,,Gold\n");
  const rows = within(await screen.findByRole("region", { name: "First rows of the file" }));
  expect(rows.getByRole("cell", { name: "Rao" })).toBeTruthy();
  expect(screen.getByText("Left out: Plan.")).toBeTruthy();
  check();
  expect(await screen.findByRole("button", { name: "Import 1 members" })).toBeTruthy();
  expect(sent()).toContain('"Asha","Rao","9876500001","asha@example.com"');
  expect(screen.getByRole("button", { name: "Download rows to fix" })).toBeTruthy();

  // Another choice of column makes that check out of date.
  fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "3" } });
  expect(screen.queryByRole("button", { name: /^Import 1/ })).toBeNull();
});

it("sends a file with the import's own columns unchanged", async () => {
  render(<MemberImportScreen />);
  const text = "first_name,last_name,phone,email\nAsha,Rao,9876500001,asha@example.com\n";
  choose(text);
  await screen.findByRole("region", { name: "First rows of the file" });
  check();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(sent()).toBe(text);
});

it("explains an Excel workbook instead of sending it", async () => {
  render(<MemberImportScreen />);
  choose("PK\u0003\u0004");
  expect((await screen.findByRole("alert")).textContent).toMatch(/Excel workbook/);
  expect(fetchMock).not.toHaveBeenCalled();
});
