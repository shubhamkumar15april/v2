// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NewPlanCard } from "@/modules/catalog/components/new-plan-card";

afterEach(cleanup);

const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.submit(screen.getByRole("button", { name: "Create" }).closest("form")!);

describe("NewPlanCard", () => {
  it("assumes no duration or price: both are typed", async () => {
    const onCreate = vi.fn(async () => null);
    render(<NewPlanCard currency="INR" onCreate={onCreate} />);
    expect(screen.getByLabelText(/^Duration days/)).toHaveValue("");
    type(/^Plan name/, "Half year");
    type(/^Price \(INR\)/, "9000");
    submit();
    expect(await screen.findByText(/Duration must be a whole number of days/)).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();

    type(/^Duration days/, "0180");
    submit();
    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith({
        name: "Half year",
        description: "",
        priceMinor: 900000,
        durationDays: 180,
        freezeAllowed: false,
        maxFreezeDays: 0,
      }),
    );
    await waitFor(() => expect(screen.getByLabelText(/^Plan name/)).toHaveValue(""));
  });

  it("keeps what was typed when the plan could not be saved", async () => {
    render(<NewPlanCard currency="INR" onCreate={async () => "A plan with this name exists."} />);
    type(/^Plan name/, "Monthly");
    type(/^Duration days/, "30");
    type(/^Price \(INR\)/, "3000");
    submit();
    expect(await screen.findByText("A plan with this name exists.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Duration days/)).toHaveValue("30");
  });
});
