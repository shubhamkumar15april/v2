export type ResolvedForgeTheme = "light" | "dark";

export const THEME_COLOR_GROUPS = [
  {
    label: "Background & glass",
    colors: {
      "bg-canvas": ["Page background", "#EEF0FA", "#10111C"],
      "backdrop-primary": ["Backdrop glow", "#B8ADFF", "#6754D0"],
      "backdrop-secondary": ["Secondary glow", "#A5E5FF", "#257589"],
      "bg-sidebar": ["Navigation", "#FFFFFF", "#161726"],
      "bg-surface": ["Cards & dialogs", "#FFFFFF", "#1B1C2B"],
      "bg-subtle": ["Inputs & inset surfaces", "#EEEDF6", "#242538"],
      "bg-hover": ["Hover surface", "#E5E3F2", "#303148"],
      border: ["Border", "#DDDDED", "#37394E"],
      "border-strong": ["Strong border", "#C9C7DC", "#50526B"],
      scrim: ["Dialog overlay", "#151226", "#090912"],
    },
  },
  {
    label: "Text & accent",
    colors: {
      "text-primary": ["Main text", "#14131E", "#F4F4F8"],
      "text-secondary": ["Secondary text", "#535268", "#ACADC4"],
      accent: ["Primary accent", "#5B4FD6", "#D9CFFF"],
      "accent-hover": ["Primary button hover", "#4A3EC4", "#E6DFFF"],
      "accent-ink": ["Primary button text", "#FFFFFF", "#171422"],
      "accent-text": ["Links & accent text", "#4B3EC4", "#C5B9FF"],
      "accent-tint": ["Selected item tint", "#5B4FD6", "#7C6FD6"],
      chart: ["Charts", "#5B4FD6", "#D9CFFF"],
    },
  },
  {
    label: "Status colors",
    colors: {
      success: ["Success icon", "#15803D", "#34D399"],
      "success-bg": ["Success background", "#ECFDF5", "#19332F"],
      "success-text": ["Success text", "#047857", "#6EE7B7"],
      warning: ["Warning icon", "#B45309", "#FBBF24"],
      "warning-bg": ["Warning background", "#FFFBEB", "#352C24"],
      "warning-text": ["Warning text", "#B45309", "#FCD34D"],
      danger: ["Error icon", "#B91C1C", "#F87171"],
      "danger-bg": ["Error background", "#FEF2F2", "#35242F"],
      "danger-text": ["Error text", "#B91C1C", "#FCA5A5"],
      "danger-solid": ["Destructive button", "#DC2626", "#DC2626"],
      "danger-ink": ["Destructive button text", "#FFFFFF", "#FFFFFF"],
      info: ["Information icon", "#1D4ED8", "#93C5FD"],
      "info-bg": ["Information background", "#EFF6FF", "#252640"],
      "info-text": ["Information text", "#1D4ED8", "#D9CFFF"],
    },
  },
] as const;

type ColorGroup = (typeof THEME_COLOR_GROUPS)[number]["colors"];
type KeysOfUnion<T> = T extends unknown ? keyof T : never;
export type ThemeColor = KeysOfUnion<ColorGroup>;
export type ThemeColors = Partial<Record<ThemeColor, string>>;

export interface ThemeAppearance {
  colors: ThemeColors;
  transparency?: number;
}

export type ThemeAppearanceByMode = Record<ResolvedForgeTheme, ThemeAppearance>;

export const THEME_COLOR_DEFINITIONS = Object.assign({}, ...THEME_COLOR_GROUPS.map(({ colors }) => colors)) as Record<
  ThemeColor,
  readonly [label: string, light: string, dark: string]
>;

const COLOR_KEYS = Object.keys(THEME_COLOR_DEFINITIONS) as ThemeColor[];
export const DEFAULT_GLASS_TRANSPARENCY = 56;

export function createDefaultThemeAppearance(): ThemeAppearanceByMode {
  return {
    light: { colors: {} },
    dark: { colors: {} },
  };
}

export function normalizeThemeColor(value: unknown): string | undefined {
  return typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value.toUpperCase() : undefined;
}

export function normalizeThemeAppearance(raw: unknown, fallback: ThemeAppearanceByMode): ThemeAppearanceByMode {
  const value = raw as Partial<ThemeAppearanceByMode> | null | undefined;
  const result = { ...fallback };
  for (const mode of ["light", "dark"] as const) {
    const profile = value?.[mode];
    if (!profile || typeof profile !== "object") continue;
    const colors: ThemeColors = {};
    for (const key of COLOR_KEYS) {
      const color = normalizeThemeColor(profile.colors?.[key]);
      if (color) colors[key] = color;
    }
    const transparency = profile.transparency;
    result[mode] = {
      colors,
      transparency:
        typeof transparency === "number" && Number.isFinite(transparency)
          ? Math.round(Math.min(100, Math.max(0, transparency)))
          : undefined,
    };
  }
  return result;
}

export function defaultThemeColor(key: ThemeColor, mode: ResolvedForgeTheme): string {
  return THEME_COLOR_DEFINITIONS[key][mode === "light" ? 1 : 2];
}

export function themeColorProperty(key: ThemeColor): string {
  return `--color-${key}`;
}

export function themeDefaultsCss(): string {
  return (["light", "dark"] as const)
    .map((mode) => {
      const selector = mode === "light" ? ":root" : "html.dark";
      const colors = COLOR_KEYS.map((key) => `${themeColorProperty(key)}:${defaultThemeColor(key, mode)};`);
      return `${selector}{${colors.join("")}--glass-transparency:${DEFAULT_GLASS_TRANSPARENCY}%;}`;
    })
    .join("");
}

function relativeLuminance(hex: string): number {
  return [0.2126, 0.7152, 0.0722].reduce((luminance, weight, component) => {
    const index = 1 + component * 2;
    const channel = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return luminance + linear * weight;
  }, 0);
}

export function colorContrast(first: string, second: string): number {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function accentColors(custom: ThemeColors): ThemeColors {
  const accent = custom.accent;
  if (!accent) return {};
  const whiteInk = colorContrast(accent, "#FFFFFF") >= 4.5;
  const hover = [1, 3, 5]
    .map((index) => {
      const channel = Number.parseInt(accent.slice(index, index + 2), 16);
      return Math.round(channel * 0.86 + (whiteInk ? 0 : 255) * 0.14)
        .toString(16)
        .padStart(2, "0");
    })
    .join("");
  return {
    "accent-tint": accent,
    "accent-hover": `#${hover.toUpperCase()}`,
    "accent-ink": whiteInk ? "#FFFFFF" : "#000000",
  };
}
