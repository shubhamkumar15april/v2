export type ResolvedForgeTheme = "light" | "dark";

export const THEME_COLOR_GROUPS = [
  {
    label: "Background & glass",
    colors: {
      "bg-canvas": ["Page background", "#F3F4F8", "#070B14"],
      "backdrop-primary": ["Backdrop glow", "#CFDCFB", "#1D4B9E"],
      "backdrop-secondary": ["Secondary glow", "#E0EAFC", "#12305F"],
      "bg-sidebar": ["Navigation", "#FFFFFF", "#121720"],
      "bg-surface": ["Cards & dialogs", "#FFFFFF", "#11161F"],
      "bg-subtle": ["Inputs & inset surfaces", "#F1F3F7", "#1A212D"],
      "bg-hover": ["Hover surface", "#E8ECF2", "#232C3A"],
      border: ["Border", "#E3E7EE", "#262F3D"],
      "border-strong": ["Strong border", "#CCD3DE", "#3B4657"],
      scrim: ["Dialog overlay", "#0F172A", "#02040A"],
    },
  },
  {
    label: "Text & accent",
    colors: {
      "text-primary": ["Main text", "#0F172A", "#F1F5F9"],
      "text-secondary": ["Secondary text", "#5B6679", "#9BA7B9"],
      accent: ["Primary accent", "#0F172A", "#F8FAFC"],
      "accent-hover": ["Primary button hover", "#1E293B", "#DFE5EE"],
      "accent-ink": ["Primary button text", "#FFFFFF", "#0F172A"],
      "accent-text": ["Links & accent text", "#2563EB", "#7DB0FF"],
      "accent-tint": ["Selected item tint", "#2563EB", "#3B82F6"],
      chart: ["Charts", "#2563EB", "#3B82F6"],
    },
  },
  {
    label: "Status colors",
    colors: {
      success: ["Success icon", "#15935A", "#34D399"],
      "success-bg": ["Success background", "#E7F7EE", "#0F2A22"],
      "success-text": ["Success text", "#047857", "#6EE7B7"],
      warning: ["Warning icon", "#D97706", "#FBBF24"],
      "warning-bg": ["Warning background", "#FEF4E2", "#2E2414"],
      "warning-text": ["Warning text", "#A34A07", "#FCD34D"],
      danger: ["Error icon", "#DC2626", "#F87171"],
      "danger-bg": ["Error background", "#FDECEC", "#331A20"],
      "danger-text": ["Error text", "#B91C1C", "#FCA5A5"],
      "danger-solid": ["Destructive button", "#DC2626", "#DC2626"],
      "danger-ink": ["Destructive button text", "#FFFFFF", "#FFFFFF"],
      info: ["Information icon", "#2563EB", "#93C5FD"],
      "info-bg": ["Information background", "#EAF1FE", "#13233F"],
      "info-text": ["Information text", "#1D4ED8", "#A9CBFF"],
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
export const DEFAULT_GLASS_TRANSPARENCY = 20;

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
