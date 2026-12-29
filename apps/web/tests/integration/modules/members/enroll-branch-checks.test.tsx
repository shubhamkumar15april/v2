// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BranchChecks } from "@/modules/members/screens/join/enroll-pay-side";

afterEach(cleanup);

describe("Branch checks on Enroll and pay", () => {
  it("says the plans failed instead of loading for ever", () => {
    const { rerender } = render(<BranchChecks planCount={null} plansFailed={false} onlineReady />);
    expect(screen.getByText("Loading plans…")).toBeInTheDocument();
    rerender(<BranchChecks planCount={0} plansFailed onlineReady />);
    expect(screen.queryByText("Loading plans…")).toBeNull();
    expect(screen.queryByText("No plans on sale yet")).toBeNull();
    expect(screen.getByText("Plans could not be loaded")).toBeInTheDocument();
    rerender(<BranchChecks planCount={3} plansFailed={false} onlineReady />);
    expect(screen.getByText("3 plans on sale")).toBeInTheDocument();
  });
});
