// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ownerStepUp, StepUpPanel } from "@/shared/ui";

describe("ownerStepUp", () => {
  it("sends six digits as an authenticator code and anything else as a recovery code", () => {
    expect(ownerStepUp("pw", " ")).toEqual({ currentPassword: "pw" });
    expect(ownerStepUp("pw", " 123456 ")).toEqual({ currentPassword: "pw", totpCode: "123456" });
    expect(ownerStepUp("pw", "ABCD-1234")).toEqual({ currentPassword: "pw", recoveryCode: "ABCD-1234" });
  });
});

describe("StepUpPanel", () => {
  it("needs a password, sends it once, and forgets it after the attempt", async () => {
    const onConfirm = vi.fn(async () => undefined);
    render(
      <StepUpPanel
        idPrefix="t"
        title="Reset password"
        description="For Desk"
        confirmLabel="Reset"
        onConfirm={onConfirm}
        onCancel={() => undefined}
      />,
    );
    const button = screen.getByRole("button", { name: "Reset" });
    expect(button).toBeDisabled();
    const password = screen.getByLabelText("Your current password");
    fireEvent.change(password, { target: { value: "my password" } });
    fireEvent.click(button);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledExactlyOnceWith({ currentPassword: "my password" }));
    await waitFor(() => expect(password).toHaveValue(""));
  });
});
