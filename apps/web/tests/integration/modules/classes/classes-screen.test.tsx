// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SessionProvider } from "@/shared/auth/session-context";
import { createInitialDemoState } from "@/demo/demo-fixtures";
import { DemoStoreProvider } from "@/demo/demo-store";
import { DEMO_STORAGE_KEY } from "@/demo/demo-store/persistence";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { ThemeProvider } from "@/shared/theme/theme-context";
import ClassesScreen from "@/modules/classes/screens/classes-screen";

let search = "";
vi.mock("next/navigation", () => ({
  usePathname: () => "/classes",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search),
}));

const show = (query = "") => {
  search = query;
  return render(
    <ThemeProvider>
      <SessionProvider>
        <DemoStoreProvider>
          <CustomizationProvider>
            <ClassesScreen />
          </CustomizationProvider>
        </DemoStoreProvider>
      </SessionProvider>
    </ThemeProvider>,
  );
};

/** The demo store reads what the browser kept just after the first render, and would undo an earlier change. */
const settled = () => act(async () => Promise.resolve());

beforeEach(() => {
  window.matchMedia ??= vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia;
  process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("forge-demo-role", "owner");
});
afterEach(() => {
  cleanup();
  delete process.env.NEXT_PUBLIC_FORGE_MODE;
});

describe("Classes workspace", () => {
  it("has its own menu: schedule, assignments, bookings and on-demand, with one Schedule class button", () => {
    show();
    const rail = screen.getByRole("navigation", { name: "Classes menu" });
    expect(within(rail).getByRole("link", { name: "Schedule" })).toHaveAttribute("aria-current", "page");
    expect(within(rail).getByRole("link", { name: "Assignments" })).toHaveAttribute("href", "/classes?tab=assignments");
    expect(within(rail).getByRole("link", { name: "Bookings & waitlists" })).toHaveAttribute(
      "href",
      "/classes?tab=bookings",
    );
    expect(within(rail).getByRole("link", { name: "On-demand classes" })).toBeInTheDocument();
    const schedule = screen.getAllByRole("link", { name: "Schedule class" });
    expect(schedule.map((link) => link.getAttribute("href"))).toEqual(["/classes/new"]);
  });

  it("shows one week at a time in both views", () => {
    show();
    expect(screen.queryByText("No classes this week.")).not.toBeInTheDocument();
    const nextWeek = screen.getByRole("button", { name: "Next week" });
    for (let step = 0; step < 8; step++) fireEvent.click(nextWeek);
    expect(screen.getByText("No classes this week.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Agenda" }));
    expect(screen.getByText("No classes this week.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "This week" }));
    expect(screen.queryByText("No classes this week.")).not.toBeInTheDocument();
  });

  it("goes to any date from the calendar, by mouse or keyboard", () => {
    show();
    const button = screen.getByRole("button", { name: /^Calendar: / });
    const before = button.getAttribute("aria-label");
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Choose a date" });
    const start = document.activeElement as HTMLElement;
    expect(start).toHaveAttribute("aria-current", "date");
    expect(within(dialog).getAllByRole("button", { pressed: true })).toHaveLength(7);
    fireEvent.keyDown(start, { key: "ArrowDown" });
    expect(document.activeElement).not.toBe(start);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-label", before);

    fireEvent.click(button);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.click(document.activeElement!);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button.getAttribute("aria-label")).not.toBe(before);
    expect(screen.getByRole("button", { name: "This week" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "This week" }));
    expect(button).toHaveAttribute("aria-label", before);
  });

  it("shows a month, whose days open the Day view", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    expect(screen.getByRole("button", { name: "Next month" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "This month in figures" })).toBeInTheDocument();
    const grid = screen.getByRole("table", { name: /^Classes in / });
    const busy = within(grid)
      .getAllByRole("button", { name: /, [1-9]\d* class/ })
      .at(0)!;
    fireEvent.click(busy);
    expect(screen.getByRole("button", { name: "Day" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("No classes on this day.")).not.toBeInTheDocument();
  });

  it("changes a trainer only when saved, and offers a member a place", async () => {
    show("tab=assignments");
    await settled();
    expect(screen.getByRole("heading", { level: 1, name: "Classes: Assignments" })).toBeInTheDocument();
    const selects = screen.queryAllByLabelText(/^Trainer for /);
    expect(selects.length).toBeGreaterThan(0);
    const select = selects[0] as HTMLSelectElement;
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    const next = select.value ? "" : select.options[1]!.value;
    fireEvent.change(select, { target: { value: next } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/has no trainer now\.|now teaches/)).toBeInTheDocument();
    expect((screen.getAllByLabelText(/^Trainer for /)[0] as HTMLSelectElement).value).toBe(next);

    fireEvent.click(screen.getAllByRole("button", { name: /^Add (member|to waitlist): / })[0]!);
    const dialog = screen.getByRole("dialog", { name: /^Add a member to / });
    expect(within(dialog).getByRole("button", { name: /^(Book seat|Add to waitlist)$/ })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps assignments for the desk", async () => {
    sessionStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify({ ...createInitialDemoState(), activeRole: "trainer" }));
    show("tab=assignments");
    await settled();
    expect(screen.queryByRole("heading", { level: 1, name: "Classes: Assignments" })).not.toBeInTheDocument();
  });

  it("lists seats and waitlists, and narrows to the classes with someone waiting", () => {
    show("tab=bookings");
    expect(screen.getByRole("heading", { level: 1, name: "Classes: Bookings & waitlists" })).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Bookings and waitlists by class" });
    const all = within(table).getAllByRole("row").length;
    expect(all).toBeGreaterThan(1);
    expect(within(table).getAllByRole("link")[0]).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/classes\/view\?id=/),
    );
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "waitlist" } });
    const rows = screen.queryAllByRole("row").length;
    expect(rows).toBeLessThanOrEqual(all);
  });

  it("gives recorded classes their own page", () => {
    show("tab=on-demand");
    expect(screen.getByRole("heading", { level: 1, name: "Classes: On-demand classes" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next week" })).not.toBeInTheDocument();
  });
});
