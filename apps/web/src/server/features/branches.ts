import { identify, type Context } from "../api/context";
import { missing } from "../api/problem";

export const branchProjection = `b.id,b.name,b.time_zone AS "timeZone",b.currency,
  b.default_country_code AS "defaultCountryCode",b.financial_year_start_month AS "financialYearStartMonth",
  b.is_default AS "isDefault",b.version`;

export type Branch = {
  id: string;
  name: string;
  timeZone: string;
  currency: string;
  defaultCountryCode: string;
  financialYearStartMonth: number;
  isDefault: boolean;
  version: number;
};

export async function branch(context: Context, lock = false): Promise<Branch> {
  const result = await context.db.one<Branch>(
    `SELECT ${branchProjection} FROM forge.branches b WHERE b.id=$1${lock ? " FOR UPDATE" : ""}`,
    [identify(context).branchId],
  );
  if (!result) missing("Branch not found.");
  return result;
}

export const defaultPolicies = {
  maxFreezeDays: 30,
  graceDays: 0,
  duplicateCheckInMinutes: 60,
  renewalWindowDays: 14,
  bookingWindowDays: 14,
};
