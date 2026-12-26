import { identify, type Context } from "../api/context";
import { conflict, missing } from "../api/problem";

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

/**
 * When the branch was closed, or null while it is open. A closure is the `closure` row of the branch's settings
 * (`{ closedAt, reason }`): the row exists only while the branch is closed.
 */
export const closedAtProjection = `(SELECT c.value->>'closedAt' FROM forge.settings c
  WHERE c.branch_id=b.id AND c.key='closure') AS "closedAt"`;

export async function branchClosedAt(context: Context, branchId: string): Promise<string | null> {
  const row = await context.db.one<{ closedAt: string | null }>(
    `SELECT ${closedAtProjection} FROM forge.branches b WHERE b.id=$1`,
    [branchId],
  );
  return row?.closedAt ?? null;
}

/** The session's branch. Only Owner operations that manage every branch pass another `branchId`. */
export async function branch(context: Context, lock = false, branchId?: string): Promise<Branch> {
  const result = await context.db.one<Branch>(
    `SELECT ${branchProjection} FROM forge.branches b WHERE b.id=$1${lock ? " FOR UPDATE" : ""}`,
    [branchId ?? identify(context).branchId],
  );
  if (!result) missing("Branch not found.");
  return result;
}

/**
 * Invoice profile: the address printed on invoices and the UPI ID (VPA) and payee name of the desk's payment QR.
 * Read through `to_jsonb` so that a database still waiting for 20261222100000_branch_invoice_profile.sql answers null
 * instead of failing every screen that lists branches.
 */
export const branchProfileProjection = `to_jsonb(b)->>'address' AS address,to_jsonb(b)->>'upi_vpa' AS "upiVpa",
  to_jsonb(b)->>'upi_payee_name' AS "upiPayeeName"`;

/** Whether Pay now works at the branch: Razorpay is on and its API keys are saved. */
export const onlinePaymentsProjection = `EXISTS (SELECT 1 FROM forge.provider_connectors pc WHERE pc.branch_id=b.id
  AND pc.category='payment' AND pc.enabled AND to_jsonb(pc)->>'api_key_ciphertext' IS NOT NULL) AS "onlinePayments"`;

export type BranchProfile = { address: string | null; upiVpa: string | null; upiPayeeName: string | null };

export async function branchProfile(context: Context, branchId: string): Promise<BranchProfile> {
  const result = await context.db.one<BranchProfile>(
    `SELECT ${branchProfileProjection} FROM forge.branches b WHERE b.id=$1`,
    [branchId],
  );
  return result ?? { address: null, upiVpa: null, upiPayeeName: null };
}

/** Says why the invoice profile cannot be saved yet, instead of failing on the missing columns. */
export async function requireBranchProfile(context: Context, branchId: string): Promise<void> {
  const row = await context.db.one<{ ready: boolean }>(
    "SELECT to_jsonb(b) ? 'upi_vpa' AS ready FROM forge.branches b WHERE b.id=$1",
    [branchId],
  );
  if (!row?.ready) conflict("The invoice address and UPI ID need the latest database update first.");
}

export const defaultPolicies = {
  maxFreezeDays: 30,
  graceDays: 0,
  duplicateCheckInMinutes: 60,
  renewalWindowDays: 14,
  bookingWindowDays: 14,
};
