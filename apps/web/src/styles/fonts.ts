import localFont from "next/font/local";

/**
 * Inter, one file for every thickness (400 to 700). How the files are made: docs/architecture/loading-strategy.md.
 *
 * The rupee sign has its own 1 KB file: Inter keeps it among the extended Latin letters, a 56 KB file that would
 * otherwise load on every page with a price. That file now loads only for a name such as "Zoë Šarić".
 */
const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "400 700",
  variable: "--font-inter",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0,U+20-7E,U+A0-AC,U+AE-FF,U+131,U+152-153,U+1D5-1D8,U+1DB-1DC,U+1DE-1DF,U+1FA-1FB,U+22A-22D,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+300-304,U+308-30A,U+323,U+327,U+1E08-1E09,U+1E2E-1E2F,U+1E4C-1E4F,U+1EA0-1EA1,U+1EA4-1EAD,U+1EB8-1EB9,U+1EBE-1EC7,U+1ECC-1ECD,U+1ED0-1ED9,U+2002,U+2009,U+200B,U+2013-2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+2032-2033,U+2039-203A,U+2044,U+20AC,U+2122,U+2191,U+2193,U+2212,U+FEFF",
    },
  ],
});

const interSymbols = localFont({
  src: "./fonts/inter-symbols.woff2",
  weight: "400 700",
  variable: "--font-inter-symbols",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+20B9" }],
});

const interExtended = localFont({
  src: "./fonts/inter-latin-ext.woff2",
  weight: "400 700",
  variable: "--font-inter-extended",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+100-130,U+132-148,U+14A-151,U+154-1C3,U+1C5-1D4,U+1D9-1DA,U+1DD,U+1E0-1F9,U+1FC-229,U+22E-254,U+256-27B,U+27E-284,U+286-290,U+292-2A4,U+2A6-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+1E00-1E07,U+1E0A-1E2D,U+1E30-1E4B,U+1E50-1E9B,U+1E9D-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20AF,U+20B1-20B5,U+20B8,U+20BA,U+20BC-20BF,U+2113",
    },
  ],
});

/** Goes on `<html>`; `--font-sans` in globals.css puts the three together. */
export const fontVariables = [inter, interSymbols, interExtended].map((font) => font.variable).join(" ");
