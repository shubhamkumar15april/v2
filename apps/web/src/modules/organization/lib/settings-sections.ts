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

/** "integrations" is only an old address: each connection is now set up where it is used, so it opens Settings. */
export type SettingsSectionId = Exclude<(typeof SETTINGS_DYNAMIC_SECTIONS)[number], "integrations">;
