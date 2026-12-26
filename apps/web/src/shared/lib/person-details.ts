/**
 * The optional "More details" of a member or an enquiry: who they are and whom to call. Shared by the forms, the
 * profile and the demo store; the server stores them as one object (`details`) on forge.members and forge.leads.
 */
export const PERSON_DETAIL_KEYS = [
  "dateOfBirth",
  "gender",
  "address",
  "relativeName",
  "relativeRelation",
  "emergencyName",
  "emergencyRelation",
  "emergencyPhone",
  "goal",
] as const;
export type PersonDetailKey = (typeof PERSON_DETAIL_KEYS)[number];

/** As stored: null where nothing was given. */
export type PersonDetails = Record<PersonDetailKey, string | null>;
/** As typed: empty where nothing was given. */
export type PersonDetailsDraft = Record<PersonDetailKey, string>;

const fromKeys = <T>(value: (key: PersonDetailKey) => T) =>
  Object.fromEntries(PERSON_DETAIL_KEYS.map((key) => [key, value(key)])) as Record<PersonDetailKey, T>;

export const EMPTY_PERSON_DETAILS: PersonDetailsDraft = fromKeys(() => "");

export const GENDERS = [
  { id: "female", label: "Female" },
  { id: "male", label: "Male" },
  { id: "other", label: "Other" },
] as const;

/** Suggestions for how a relative or an emergency contact is related; anything else can be typed. */
export const RELATIONS = [
  "Father",
  "Mother",
  "Husband",
  "Wife",
  "Brother",
  "Sister",
  "Son",
  "Daughter",
  "Friend",
  "Guardian",
] as const;

export function draftOfDetails(details: Partial<PersonDetails> | null | undefined): PersonDetailsDraft {
  return fromKeys((key) => details?.[key] ?? "");
}

/** What is sent and stored: trimmed, null where empty. */
export function detailsFromDraft(draft: PersonDetailsDraft): PersonDetails {
  return fromKeys((key) => draft[key].trim() || null);
}

export function hasDetails(details: Partial<PersonDetails> | null | undefined): boolean {
  return PERSON_DETAIL_KEYS.some((key) => Boolean(details?.[key]?.trim()));
}

/** The first problem in what was typed, in plain words; the server checks again. */
export function personDetailsProblem(draft: PersonDetailsDraft, today: string): string | null {
  if (draft.dateOfBirth && (draft.dateOfBirth > today || draft.dateOfBirth < "1900-01-01"))
    return "Date of birth must be in the past.";
  if (draft.emergencyPhone.trim() && !draft.emergencyName.trim()) return "Enter the emergency contact's name.";
  if (draft.emergencyName.trim() && !draft.emergencyPhone.trim()) return "Enter the emergency contact's mobile number.";
  return null;
}

/** Whole years between two calendar days. */
export function ageOn(dateOfBirth: string, today: string): number {
  const years = Number(today.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return today.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
}
