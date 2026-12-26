import { isMajorAmount, majorAmountRule, majorToMinor } from "@/shared/lib/money";

/** The server's limits for duration and freeze days (`server/features/catalog.ts` `newPlanVersion`). */
const MAX_DAYS = 36600;

/** What every plan version carries, in the units the API stores. */
export interface PlanTerms {
  priceMinor: number;
  durationDays: number;
  freezeAllowed: boolean;
  maxFreezeDays: number;
}

/** As typed: text, so a field can be empty. */
export interface PlanTermsText {
  price: string;
  durationDays: string;
  maxFreezeDays: string;
}

const wholeNumber = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : NaN);

/**
 * Checks the typed price, duration and freeze days, or says the first problem in plain words. Prices are typed in
 * major units with no more decimals than the plan's currency has.
 */
export function readPlanTerms(text: PlanTermsText, currency: string): { terms: PlanTerms } | { error: string } {
  const priceRule = `Enter the price as ${majorAmountRule(currency)}.`;
  if (!isMajorAmount(text.price, currency)) return { error: priceRule };
  const priceMinor = majorToMinor(text.price, currency);
  if (!Number.isSafeInteger(priceMinor)) return { error: priceRule };
  const durationDays = wholeNumber(text.durationDays);
  if (!(durationDays >= 1 && durationDays <= MAX_DAYS)) {
    return { error: `Duration must be a whole number of days between 1 and ${MAX_DAYS}.` };
  }
  const maxFreezeDays = wholeNumber(text.maxFreezeDays);
  if (!(maxFreezeDays >= 0 && maxFreezeDays <= MAX_DAYS)) {
    return { error: `Max freeze days must be a whole number between 0 and ${MAX_DAYS}.` };
  }
  return { terms: { priceMinor, durationDays, freezeAllowed: maxFreezeDays > 0, maxFreezeDays } };
}
