// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/shared/auth/session-context", () => ({
  useSession: () => ({ apiFetch: vi.fn() }),
  ApiProblemError: class extends Error {},
}));

import { OccupancyCard } from "@/modules/operations/screens/attendance/occupancy-card";

describe("In the gym now", () => {
  it("tells loading apart from a database that cannot record check-outs yet", () => {
    const { rerender } = render(<OccupancyCard occupancy={undefined} onChanged={async () => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading who is in the gym");
    expect(screen.queryByText("Not available yet")).toBeNull();
    rerender(<OccupancyCard occupancy={null} onChanged={async () => {}} />);
    expect(screen.getByText("Not available yet")).toBeInTheDocument();
    expect(screen.getByText(/Check-out needs the latest database update first/)).toBeInTheDocument();
  });
});
