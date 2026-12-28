// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FormErrors } from "@/shared/ui/form-errors";

function renderForm(onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())) {
  render(
    <>
      <FormErrors />
      <form onSubmit={onSubmit}>
        <label htmlFor="name">Name</label>
        <input id="name" required />
        <label>
          Email
          <input type="email" defaultValue="neha" aria-describedby="hint" />
        </label>
        <p id="hint">Used for receipts</p>
        <label htmlFor="plan">Plan</label>
        <select id="plan" required defaultValue="">
          <option value="">Choose</option>
          <option value="m">Monthly</option>
        </select>
        <button type="submit">Save</button>
      </form>
    </>,
  );
  return onSubmit;
}

describe("FormErrors", () => {
  afterEach(cleanup);

  it("marks every refused field beside it, goes to the first and sends nothing", async () => {
    const onSubmit = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true"));

    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Fill in this field.");
    expect(screen.getByLabelText("Name")).toHaveFocus();
    expect(screen.getByLabelText("Plan")).toHaveAccessibleDescription("Choose one.");
    // The message sits inside this field's label, yet the label still names the field alone.
    const email = screen.getByRole("textbox", { name: "Email" });
    expect(email).toHaveAccessibleDescription("Used for receipts Enter an email like name@example.com.");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("removes a mark once its field is right, and then lets the form through", async () => {
    const onSubmit = renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.querySelectorAll(".field-error")).toHaveLength(3));

    fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Neha" } });
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
    expect(document.querySelectorAll(".field-error")).toHaveLength(2);

    const email = screen.getByRole("textbox", { name: "Email" });
    fireEvent.input(email, { target: { value: "neha@example.com" } });
    expect(email).toHaveAttribute("aria-describedby", "hint");
    fireEvent.change(screen.getByLabelText("Plan"), { target: { value: "m" } });
    expect(document.querySelectorAll(".field-error")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
