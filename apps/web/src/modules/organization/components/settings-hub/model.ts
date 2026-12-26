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
    title: "All settings, expanded",
    subtitle: "Every workspace and personal control on one page",
    href: "/settings/all",
  },
  branch: {
    title: "Branch & policies",
    subtitle: "Timezone, currency, and attendance, freeze, and booking policies",
    href: "/settings/branch",
  },
  locations: {
    title: "Branches",
    subtitle: "Switch the active branch or add another gym branch",
    href: "/settings/locations",
  },
  desk: {
    title: "Gym desk layout",
    subtitle: "Show, hide, and reorder Gym Desk KPIs, widgets, and Quick Actions",
    href: "/settings/desk",
  },
  appearance: {
    title: "Appearance & menu",
    subtitle: "Theme palette, glass transparency, role presets, and sidebar pins",
    href: "/settings/appearance",
  },
  team: {
    title: "Staff accounts",
    subtitle: "Moved: staff access, imports, audit, privacy and reconciliation each have their own page",
    href: "/settings/team",
  },
  account: {
    title: "Account & security",
    subtitle: "Password rotation, TOTP multi-factor authentication, and active sessions",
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

export function parsePoliciesJson(raw: string): BranchPolicyFields {
  try {
    const obj = JSON.parse(raw || "{}") as Partial<BranchPolicyFields>;
    return {
      maxFreezeDays: Number.isFinite(obj.maxFreezeDays) ? Number(obj.maxFreezeDays) : DEFAULT_POLICIES.maxFreezeDays,
      graceDays: Number.isFinite(obj.graceDays) ? Number(obj.graceDays) : DEFAULT_POLICIES.graceDays,
      duplicateCheckInMinutes: Number.isFinite(obj.duplicateCheckInMinutes)
        ? Number(obj.duplicateCheckInMinutes)
        : DEFAULT_POLICIES.duplicateCheckInMinutes,
      renewalWindowDays: Number.isFinite(obj.renewalWindowDays)
        ? Number(obj.renewalWindowDays)
        : DEFAULT_POLICIES.renewalWindowDays,
      bookingWindowDays: Number.isFinite(obj.bookingWindowDays)
        ? Number(obj.bookingWindowDays)
        : DEFAULT_POLICIES.bookingWindowDays,
    };
  } catch {
    return { ...DEFAULT_POLICIES };
  }
}

/** Words that find each section in the settings filter. */
export const SECTION_SEARCH_INDEX: Record<LeafSectionId, string> = {
  branch:
    "branch identity name timezone currency country financial year policy rules freeze grace duplicate check-in renewal booking horizon json",
  locations: "locations branches switch create add gym multi-branch currency",
  desk: "gym desk layout dashboard sections order kpi overview active members attendance revenue outstanding quick actions shortcuts",
  appearance:
    "appearance branding theme color mode dark light system obsidian studio accent palette custom colors hex liquid glass transparency background surface border status tagline add member role presets sidebar modules pins navigation menu reset branch default",
  account: "account security password passphrase totp mfa two-factor recovery codes sign out session",
};
