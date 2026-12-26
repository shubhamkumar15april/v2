// Money typed at the desk ↔ integer minor units (architecture review AR-03).
//
// The API stores amounts as integers in the currency's ISO 4217 minor unit (paise for INR, yen for JPY, fils for KWD).
// Screens used to multiply and divide by 100 in about 25 places, which is right only for currencies with two decimals.
// Every conversion goes through these helpers instead, so the number of decimals comes from the currency.

const digitsCache = new Map<string, number>();

/** Decimals of the currency's minor unit (2 for INR and USD, 0 for JPY, 3 for KWD); 2 if the code is unknown. */
export function currencyDigits(currency = "INR"): number {
  const code = currency.trim().toUpperCase();
  const cached = digitsCache.get(code);
  if (cached !== undefined) return cached;
  let digits = 2;
  try {
    const resolved = new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions();
    digits = resolved.maximumFractionDigits ?? 2;
  } catch {
    // Not an ISO 4217 code: keep two decimals.
  }
  digitsCache.set(code, digits);
  return digits;
}

/**
 * Integer minor units for an amount typed in major units ("1999.50" INR → 199950). Rounds to the nearest minor unit;
 * an empty string is 0, and text that is not a number gives NaN (callers validate with `Number.isSafeInteger`).
 */
export function majorToMinor(major: string | number, currency = "INR"): number {
  const value = typeof major === "number" ? major : Number(major.trim() === "" ? "0" : major);
  return Math.round(value * 10 ** currencyDigits(currency));
}

/** Major units for a form field, dropping all-zero decimals (199950 INR → "1999.50"; 150000 → "1500"). */
export function minorToMajorInput(minor: number, currency = "INR"): string {
  const digits = currencyDigits(currency);
  const fixed = (minor / 10 ** digits).toFixed(digits);
  return digits === 0 ? fixed : fixed.replace(/\.0+$/, "");
}

/** Major units as a number, for arithmetic shown on screen only (never sent to the API). */
export function minorToMajor(minor: number, currency = "INR"): number {
  return minor / 10 ** currencyDigits(currency);
}

/** The smallest amount a money field accepts, as its `step`/`min` ("0.01" INR, "1" JPY, "0.001" KWD). */
export function minorUnitStep(currency = "INR"): string {
  const digits = currencyDigits(currency);
  return digits === 0 ? "1" : (1 / 10 ** digits).toFixed(digits);
}

const digitWords = ["no", "one", "two", "three", "four"];

/** True when the text is a non-negative amount with no more decimals than the currency has ("1999.50" INR). */
export function isMajorAmount(text: string, currency = "INR"): boolean {
  const digits = currencyDigits(currency);
  const pattern = digits === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${digits}})?$`);
  return pattern.test(text.trim());
}

/** "a number with at most two decimals" (INR), "a whole number" (JPY), for validation messages. */
export function majorAmountRule(currency = "INR"): string {
  const digits = currencyDigits(currency);
  if (digits === 0) return "a whole number";
  return `a number with at most ${digitWords[digits] ?? digits} decimal${digits === 1 ? "" : "s"}`;
}
