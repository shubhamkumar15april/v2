import type { BranchSettings } from "../../api/settings";
import type { SettingsSectionId } from "../../lib/settings-sections";

export type SettingsPayload = BranchSettings;

export interface BranchPolicyFields {
  maxFreezeDays: number;
  graceDays: number;
  duplicateCheckInMinutes: number;
  renewalWindowDays: number;
  bookingWindowDays: number;
}

/** "team" is only an old address now: it forwards to Staff accounts (docs/architecture/navigation-review.md §5.3). */
export type LeafSectionId = Exclude<SettingsSectionId, "all" | "team">;
export type ActiveSettingsMode = "hub" | SettingsSectionId;

export const SECTION_META: Record<SettingsSectionId, { title: string; subtitle: string; href: string }> = {
  all: {
    title: "All settings on one page",
    subtitle: "Everything you can change, one below the other",
    href: "/settings/all",
  },
  branch: {
    title: "Branch & policies",
    subtitle: "Time zone, currency, UPI payments and the gym's rules",
    href: "/settings/branch",
  },
  locations: {
    title: "Branches",
    subtitle: "Switch to another branch or add one",
    href: "/settings/locations",
  },
  desk: {
    title: "Gym desk & alerts",
    subtitle: "Choose what the Gym desk shows, and which alerts you get",
    href: "/settings/desk",
  },
  appearance: {
    title: "Appearance & menu",
    subtitle: "Colours, light or dark, and what the menu shows",
    href: "/settings/appearance",
  },
  team: {
    title: "Staff accounts",
    subtitle: "Moved: staff access, imports, audit, privacy and reconciliation each have their own page",
    href: "/settings/team",
  },
  account: {
    title: "Account & security",
    subtitle: "Your password, two-step sign-in and signed-in devices",
    href: "/settings/account",
  },
};

export const DEFAULT_POLICIES: BranchPolicyFields = {
  maxFreezeDays: 30,
  graceDays: 0,
  duplicateCheckInMinutes: 60,
  renewalWindowDays: 14,
  bookingWindowDays: 14,
};

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** The gym rules, each with what it does and the range this page accepts. */
export const POLICY_RULES: readonly {
  key: keyof BranchPolicyFields;
  id: string;
  label: string;
  unit: "days" | "min";
  hint: string;
  min: number;
  max: number;
}[] = [
  {
    key: "graceDays",
    id: "pol-grace",
    label: "Grace days after a membership ends",
    unit: "days",
    hint: "How long a member still counts as active after the last day. 0 means no extra days.",
    min: 0,
    max: 60,
  },
  {
    key: "maxFreezeDays",
    id: "pol-freeze",
    label: "Longest freeze",
    unit: "days",
    hint: "The most days one freeze can last. A plan can allow fewer, never more.",
    min: 0,
    max: 180,
  },
  {
    key: "duplicateCheckInMinutes",
    id: "pol-dup",
    label: "Repeat check-in time",
    unit: "min",
    hint: "A second check-in by the same member within this time is treated as a repeat.",
    min: 0,
    max: 1440,
  },
  {
    key: "renewalWindowDays",
    id: "pol-renew",
    label: "Renewal reminder period",
    unit: "days",
    hint: "A membership is listed as due for renewal this many days before and after it ends.",
    min: 1,
    max: 90,
  },
  {
    key: "bookingWindowDays",
    id: "pol-book",
    label: "Class booking period",
    unit: "days",
    hint: "How many days ahead a class can be booked.",
    min: 1,
    max: 90,
  },
];

function storedPolicies(raw: string): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(raw || "{}");
    return typeof stored === "object" && stored !== null && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function parsePoliciesJson(raw: string): BranchPolicyFields {
  const stored = storedPolicies(raw);
  const policies = { ...DEFAULT_POLICIES };
  for (const { key } of POLICY_RULES) {
    if (Number.isFinite(stored[key])) policies[key] = Number(stored[key]);
  }
  return policies;
}

/**
 * The rules to store: only what was changed here, within its range. Anything else in the stored rules stays as it is.
 * Null when no rule was changed.
 */
export function changedPoliciesJson(raw: string, typed: BranchPolicyFields): string | null {
  const before = parsePoliciesJson(raw);
  const changed = POLICY_RULES.filter(({ key }) => typed[key] !== before[key]).map(
    ({ key, min, max }) => [key, Math.min(max, Math.max(min, typed[key]))] as const,
  );
  return changed.length === 0 ? null : JSON.stringify({ ...storedPolicies(raw), ...Object.fromEntries(changed) });
}

/** Words that find each section in the settings filter. */
export const SECTION_SEARCH_INDEX: Record<LeafSectionId, string> = {
  branch:
    "branch identity name timezone time zone currency country financial year policy policies rules freeze grace duplicate repeat check-in renewal reminder class booking horizon address invoice upi vpa payment",
  locations: "locations branches switch create add gym multi-branch currency",
  desk: "owner alerts notifications bell gym desk layout dashboard sections order kpi overview active members attendance revenue outstanding quick actions shortcuts",
  appearance:
    "appearance branding theme color mode dark light system obsidian studio accent palette custom colors hex liquid glass transparency background surface border status tagline add member role presets sidebar modules pins navigation menu reset branch default",
  account:
    "account security password passphrase totp mfa two-factor two-step verification recovery codes devices sign out session",
};
