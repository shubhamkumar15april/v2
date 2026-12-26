// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { trackUnsavedInput } from "@/shared/auth/unsaved-input";

function field(html: string, selector: string): HTMLElement {
  document.body.innerHTML = html;
  return document.querySelector(selector) as HTMLElement;
}

describe("trackUnsavedInput", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    window.history.replaceState({}, "", "/");
  });

  it("counts typing in form fields on the current page until cleared", () => {
    window.history.replaceState({}, "", "/expenses");
    const tracker = trackUnsavedInput(document);
    expect(tracker.hasUnsavedInput()).toBe(false);
    field("<form><textarea name='note'></textarea></form>", "textarea").dispatchEvent(
      new Event("input", { bubbles: true }),
    );
    expect(tracker.hasUnsavedInput()).toBe(true);
    tracker.clear();
    expect(tracker.hasUnsavedInput()).toBe(false);
    tracker.dispose();
  });

  it("forgets typing once the page changes", () => {
    window.history.replaceState({}, "", "/expenses");
    const tracker = trackUnsavedInput(document);
    field("<select><option>a</option></select>", "select").dispatchEvent(new Event("change", { bubbles: true }));
    expect(tracker.hasUnsavedInput()).toBe(true);
    window.history.replaceState({}, "", "/members");
    expect(tracker.hasUnsavedInput()).toBe(false);
    tracker.dispose();
  });

  it("ignores shell controls and search boxes", () => {
    const tracker = trackUnsavedInput(document);
    field("<header><select><option>dark</option></select></header>", "select").dispatchEvent(
      new Event("change", { bubbles: true }),
    );
    field("<input type='search' />", "input").dispatchEvent(new Event("input", { bubbles: true }));
    field("<div role='search'><input /></div>", "input").dispatchEvent(new Event("input", { bubbles: true }));
    expect(tracker.hasUnsavedInput()).toBe(false);
    tracker.dispose();
    field("<input />", "input").dispatchEvent(new Event("input", { bubbles: true }));
    expect(tracker.hasUnsavedInput()).toBe(false);
  });
});
