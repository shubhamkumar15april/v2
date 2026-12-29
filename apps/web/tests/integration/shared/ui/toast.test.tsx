// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import React, { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadSection } from "@/shared/ui/read-section";
import { Toast, ToastHost, toastTime } from "@/shared/ui/toast";

function Page({ first = "Shift added." }: { first?: string }) {
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <div>
      <button onClick={() => setSaved(first)}>save</button>
      <button onClick={() => setSaved("Shift removed.")}>remove</button>
      <Toast onClose={() => setSaved(null)}>{saved}</Toast>
    </div>
  );
}

describe("toast", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  it("is announced from a place that was there before the words, outside the page's own boxes", () => {
    const { container } = render(<Page />);
    const place = screen.getByRole("status");
    expect(place).toBeEmptyDOMElement();
    expect(container).not.toContainElement(place);
    press("save");
    expect(place).toHaveTextContent("Shift added.");
  });

  it("goes away by itself, and the same message can come again", () => {
    render(<Page />);
    press("save");
    wait(toastTime("Shift added.") - 1);
    expect(screen.getByText("Shift added.")).toBeInTheDocument();
    wait(1);
    expect(screen.queryByText("Shift added.")).toBeNull();
    press("save");
    expect(screen.getByText("Shift added.")).toBeInTheDocument();
  });

  it("waits while it is pointed at, and a newer message is not held back by that", () => {
    render(<Page />);
    press("save");
    fireEvent.pointerEnter(screen.getByText("Shift added.").parentElement!);
    wait(60_000);
    expect(screen.getByText("Shift added.")).toBeInTheDocument();
    press("remove");
    wait(toastTime("Shift removed."));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("can be dismissed, and gives a long message more time", () => {
    render(<Page />);
    press("save");
    press("Dismiss message");
    expect(screen.queryByText("Shift added.")).toBeNull();
    expect(toastTime("x".repeat(120))).toBeGreaterThan(toastTime("Saved."));
  });
});

describe("a message whose page closes", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const App = ({ signedIn = true, page = true }) => (
    <>
      {signedIn ? <ToastHost /> : null}
      {page ? <Page /> : <p>another page</p>}
    </>
  );
  const save = () => fireEvent.click(screen.getByRole("button", { name: "save" }));

  it("stays for its time on the next page, and goes away there", () => {
    const { rerender } = render(<App />);
    save();
    rerender(<App page={false} />);
    expect(screen.getAllByText("Shift added.")).toHaveLength(1);
    act(() => vi.advanceTimersByTime(toastTime("Shift added.")));
    expect(screen.queryByText("Shift added.")).toBeNull();
  });

  it("is gone once nobody is signed in, and does not come back", () => {
    const { rerender } = render(<App />);
    save();
    rerender(<App page={false} />);
    rerender(<App page={false} signedIn={false} />);
    expect(screen.queryByText("Shift added.")).toBeNull();
    rerender(<App page={false} />);
    expect(screen.queryByText("Shift added.")).toBeNull();
  });
});

describe("skeleton", () => {
  afterEach(cleanup);
  const read = { data: null, loading: true, error: null, reload: vi.fn() } as never;

  it("holds the place of a list with rows, and only says what is loading to screen readers", () => {
    render(
      <ReadSection read={read} label="members" rows={8}>
        {() => <p>never</p>}
      </ReadSection>,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/^Loading members…$/);
    expect(status.querySelector(".sr-only")).toHaveTextContent("Loading members…");
    expect(status.querySelectorAll(":scope > [aria-hidden]")).toHaveLength(8);
  });
});
