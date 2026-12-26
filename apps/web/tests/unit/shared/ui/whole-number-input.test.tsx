// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WholeNumberInput, wholeNumberText } from "@/shared/ui/whole-number-input";

afterEach(cleanup);

describe("wholeNumberText", () => {
  it("keeps digits only and drops leading zeros", () => {
    expect(["030", "0", "00", "", "3 0 days", "-5", "1.5"].map(wholeNumberText)).toEqual([
      "30",
      "0",
      "0",
      "",
      "30",
      "5",
      "15",
    ]);
  });
});

describe("WholeNumberInput", () => {
  function Field() {
    const [days, setDays] = useState("0");
    return <WholeNumberInput aria-label="Days" unit="days" value={days} onValueChange={setDays} />;
  }

  it("is a typed field: a number typed after the 0 replaces it, and it can be emptied", () => {
    render(<Field />);
    const input = screen.getByLabelText("Days");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(input).not.toHaveAttribute("type", "number");
    fireEvent.change(input, { target: { value: "030" } });
    expect(input).toHaveValue("30");
    fireEvent.change(input, { target: { value: "" } });
    expect(input).toHaveValue("");
  });
});
