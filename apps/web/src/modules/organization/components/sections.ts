export const SETTINGS_DYNAMIC_SECTIONS = [
  "all",
  "branch",
  "locations",
  "desk",
  "appearance",
  "integrations",
  "team",
  "account",
] as const;

export type SettingsSectionId = (typeof SETTINGS_DYNAMIC_SECTIONS)[number];
