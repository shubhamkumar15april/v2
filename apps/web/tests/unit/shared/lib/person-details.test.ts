import { describe, expect, it } from "vitest";
import {
  EMPTY_PERSON_DETAILS,
  ageOn,
  detailsFromDraft,
  draftOfDetails,
  hasDetails,
  personDetailsProblem,
} from "@/shared/lib/person-details";

const today = "2026-12-24";

describe("optional details of a member or an enquiry", () => {
  it("stores trimmed text, and null where nothing was typed", () => {
    const draft = { ...EMPTY_PERSON_DETAILS, relativeName: " Asha Rao ", goal: "  " };
    const stored = detailsFromDraft(draft);
    expect(stored.relativeName).toBe("Asha Rao");
    expect(stored.goal).toBeNull();
    expect(draftOfDetails(stored).relativeName).toBe("Asha Rao");
    expect(hasDetails(stored)).toBe(true);
    expect(hasDetails(detailsFromDraft(EMPTY_PERSON_DETAILS))).toBe(false);
    expect(draftOfDetails(null)).toEqual(EMPTY_PERSON_DETAILS);
  });

  it("wants a past date of birth, and an emergency contact with both a name and a number", () => {
    const problem = (typed: Partial<typeof EMPTY_PERSON_DETAILS>) =>
      personDetailsProblem({ ...EMPTY_PERSON_DETAILS, ...typed }, today);
    expect(problem({})).toBeNull();
    expect(problem({ dateOfBirth: "2027-01-01" })).toBe("Date of birth must be in the past.");
    expect(problem({ emergencyPhone: "98" })).toBe("Enter the emergency contact's name.");
    expect(problem({ emergencyName: "Ravi" })).toBe("Enter the emergency contact's mobile number.");
    expect(problem({ emergencyName: "Ravi", emergencyPhone: "98" })).toBeNull();
  });

  it("counts whole years", () => {
    expect(ageOn("1990-12-24", today)).toBe(36);
    expect(ageOn("1990-12-25", today)).toBe(35);
  });
});
