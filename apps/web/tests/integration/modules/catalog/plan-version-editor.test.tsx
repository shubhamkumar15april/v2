// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PlanVersionEditor, readPlanVersionDraft } from "@/modules/catalog/components/plan-version-editor";

const current = {
  versionNo: 2,
  priceMinor: 300000,
  currency: "INR",
  durationDays: 30,
  freezeAllowed: true,
  maxFreezeDays: 7,
};

afterEach(cleanup);

describe("readPlanVersionDraft", () => {
  const fields = { price: "3500.50", durationDays: "30", maxFreezeDays: "0", effectiveFrom: "2026-12-23" };

  it("accepts as many decimals as the plan's currency has (P-2)", () => {
    expect(readPlanVersionDraft({ ...fields, price: "35.555" }, current)).toEqual({
      error: "Enter the price as a number with at most two decimals.",
    });
    const yen = { ...current, currency: "JPY", priceMinor: 3000 };
    expect(readPlanVersionDraft({ ...fields, price: "3500.5" }, yen)).toEqual({
      error: "Enter the price as a whole number.",
    });
    expect(readPlanVersionDraft({ ...fields, price: "3500" }, yen)).toMatchObject({ draft: { priceMinor: 3500 } });
    const dinar = { ...current, currency: "KWD", priceMinor: 3000 };
    expect(readPlanVersionDraft({ ...fields, price: "3.125" }, dinar)).toMatchObject({ draft: { priceMinor: 3125 } });
  });

  it("turns the typed price into minor units and freeze days of 0 into no freeze", () => {
    expect(readPlanVersionDraft(fields, current)).toEqual({
      draft: {
        priceMinor: 350050,
        durationDays: 30,
        freezeAllowed: false,
        maxFreezeDays: 0,
        effectiveFrom: "2026-12-23",
      },
    });
  });

  it("rejects bad prices, out-of-range days and an unchanged version", () => {
    expect(readPlanVersionDraft({ ...fields, price: "35.555" }, current)).toHaveProperty("error");
    expect(readPlanVersionDraft({ ...fields, price: "-1" }, current)).toHaveProperty("error");
    expect(readPlanVersionDraft({ ...fields, durationDays: "0" }, current)).toEqual({
      error: "Duration must be a whole number of days between 1 and 36600.",
    });
    expect(readPlanVersionDraft({ ...fields, maxFreezeDays: "2.5" }, current)).toHaveProperty("error");
    expect(readPlanVersionDraft({ ...fields, effectiveFrom: "" }, current)).toHaveProperty("error");
    expect(readPlanVersionDraft({ ...fields, price: "3000", maxFreezeDays: "7" }, current)).toEqual({
      error: "Nothing changed from v2. Change the price, duration or freeze days.",
    });
  });
});

describe("PlanVersionEditor", () => {
  function renderEditor(onSave = vi.fn(async () => undefined)) {
    const onSaved = vi.fn();
    render(
      <PlanVersionEditor
        planName="Monthly"
        current={current}
        defaultEffectiveFrom="2026-12-22"
        onSave={onSave}
        onSaved={onSaved}
      />,
    );
    return { onSave, onSaved };
  }

  it("opens prefilled with the current version and sends the edited price as a new version", async () => {
    const { onSave, onSaved } = renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "New version" }));
    expect(screen.getByLabelText("Price (INR)")).toHaveProperty("value", "3000");
    expect(screen.getByLabelText("Duration days")).toHaveProperty("value", "30");
    expect(screen.getByLabelText("Max freeze days")).toHaveProperty("value", "7");
    expect(screen.getByLabelText("Effective from")).toHaveProperty("value", "2026-12-22");

    fireEvent.change(screen.getByLabelText("Price (INR)"), { target: { value: "3200" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create v3" }));
    });

    expect(onSave).toHaveBeenCalledWith({
      priceMinor: 320000,
      durationDays: 30,
      freezeAllowed: true,
      maxFreezeDays: 7,
      effectiveFrom: "2026-12-22",
    });
    expect(onSaved).toHaveBeenCalledWith(expect.stringContaining("Created v3 of Monthly"));
    expect(screen.getByRole("button", { name: "New version" })).toBeTruthy();
  });

  it("shows the problem without calling the server when nothing changed", async () => {
    const { onSave } = renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "New version" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create v3" }));
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Nothing changed from v2");
  });

  it("keeps the form open with the server's message when saving fails", async () => {
    const { onSaved } = renderEditor(
      vi.fn(async () => {
        throw new Error("Plan not found.");
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "New version" }));
    fireEvent.change(screen.getByLabelText("Duration days"), { target: { value: "90" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create v3" }));
    });
    expect(screen.getByRole("alert").textContent).toBe("Plan not found.");
    expect(onSaved).not.toHaveBeenCalled();
  });
});
