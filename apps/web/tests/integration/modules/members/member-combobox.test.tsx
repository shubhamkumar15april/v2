// @vitest-environment jsdom
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DemoStoreProvider } from "@/demo/demo-store";
import { SessionProvider } from "@/shared/auth/session-context";
import { MemberCombobox } from "@/modules/members/components/member-combobox";

describe("MemberCombobox component", () => {
  const originalMode = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = originalMode;
  });

  it("filters localOptions, supports selection by click and keyboard, and clears selection", () => {
    const onChange = vi.fn();
    const options = [
      { id: "m_01", displayName: "Aarav Sharma", memberCode: "FG-0001", phone: "9800011111" },
      { id: "m_02", displayName: "Priya Nair", memberCode: "FG-0002", phone: "9800022222" },
    ];

    function Harness() {
      const [val, setVal] = React.useState("");
      return (
        <SessionProvider>
          <DemoStoreProvider>
            <MemberCombobox
              id="test-member-cb"
              label="Member"
              value={val}
              onChange={(nextId, opt) => {
                setVal(nextId);
                onChange(nextId, opt);
              }}
              localOptions={options}
            />
          </DemoStoreProvider>
        </SessionProvider>
      );
    }

    render(<Harness />);
    const input = screen.getByLabelText("Member");
    expect(input).toHaveAttribute("role", "combobox");

    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Priya" } });
    expect(screen.queryByText("Aarav Sharma")).not.toBeInTheDocument();
    expect(screen.getByText("Priya Nair")).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("m_02", options[1]);
    expect(input).toHaveValue("Priya Nair (FG-0002)");

    const clearBtn = screen.getByRole("button", { name: "Clear" });
    fireEvent.click(clearBtn);
    expect(onChange).toHaveBeenCalledWith("", null);
    expect(input).toHaveValue("");
  });
});
