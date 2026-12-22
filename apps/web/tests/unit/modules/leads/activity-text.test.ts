import { describe, expect, it } from "vitest";

import { describeLeadActivity } from "@/modules/leads/lib/activity-text";

describe("describeLeadActivity", () => {
  it("formats the stored machine notes", () => {
    expect(describeLeadActivity("created", "Stage: new (walk_in)")).toBe("Stage New, source Walk in");
    expect(describeLeadActivity("stage_changed", "trial_booked -> won")).toBe("Trial booked → Won");
    expect(describeLeadActivity("converted", "Created new member mem_3f2a9c")).toBe("Created a new member");
    expect(describeLeadActivity("converted", "Linked to existing member mem_77")).toBe("Linked to an existing member");
  });

  it("leaves notes typed by staff unchanged", () => {
    expect(describeLeadActivity("call", "Asked about evening batches -> call back")).toBe(
      "Asked about evening batches -> call back",
    );
    expect(describeLeadActivity("created", "Imported")).toBe("Imported");
  });
});
