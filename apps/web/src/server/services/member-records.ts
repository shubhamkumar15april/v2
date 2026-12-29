// Finding and checking one member: shared by every feature that works on a member, so none of them imports another.
import {
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/max";
import { identify, type Context } from "../api/context";
import { optional } from "../api/input";
import { invalid, missing } from "../domain/problem";
import type { PersonDetails } from "./person-details";

export type Member = {
  id: string;
  firstName: string;
  lastName: string;
  memberCode: string;
  branchId: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  status: string;
  version: number;
  createdAt: Date;
  allowDuplicatePhone: boolean;
  duplicatePhoneReason: string | null;
  /** Null while the database is still waiting for the column. */
  details: PersonDetails | null;
};

const memberFields = `m.id,m.branch_id AS "branchId",m.member_code AS "memberCode",m.first_name AS "firstName",
  m.last_name AS "lastName",m.phone,m.email,m.notes,m.status,m.version,m.created_at AS "createdAt",
  m.allow_duplicate_phone AS "allowDuplicatePhone",m.duplicate_phone_reason AS "duplicatePhoneReason",
  to_jsonb(m)->'details' AS details`;

export function optionalEmail(raw: unknown): string | null {
  if (typeof raw === "string" && raw.trim() === "") return null;
  const value = optional(raw, "email", 320);
  if (!value) return null;
  const lower = value.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) invalid("Enter a valid email address.");
  return lower;
}

const callingRegions = new Map<string, CountryCode>([
  ["1", "US"],
  ["7", "RU"],
  ["44", "GB"],
  ["61", "AU"],
]);
export function normalizePhone(raw: unknown, defaultCountryCode: string): string | null {
  const value = optional(raw, "phone", 80);
  if (!value) return null;
  const callCode = defaultCountryCode.replace(/^\+/, "");
  const region =
    callingRegions.get(callCode) ?? getCountries().find((item) => getCountryCallingCode(item) === callCode) ?? "IN";
  const parsed = parsePhoneNumberFromString(value, { defaultCountry: region, extract: false });
  if (!parsed?.isValid()) invalid("Phone number is not valid.");
  return parsed.number;
}

export async function member(
  context: Context,
  memberId = context.params.id,
  options: { lock?: boolean; active?: boolean; assigned?: boolean } = {},
): Promise<Member> {
  const a = identify(context);
  const result = await context.db.one<Member>(
    `
    SELECT ${memberFields} FROM forge.members m WHERE m.id=$1 AND m.branch_id=$2
      AND (NOT $3::bool OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
        WHERE t.member_id=m.id AND t.branch_id=m.branch_id AND t.trainer_id=$4 AND t.assigned_to IS NULL))
    ${options.lock ? "FOR UPDATE OF m" : ""}
  `,
    [memberId, a.branchId, options.assigned || a.role === "trainer", a.trainerId],
  );
  if (!result || (options.active && result.status === "anonymized")) missing("Member not found.");
  return result;
}

/** How many days after its end a plan still lets its member in: the branch's policy, none unless changed. */
export const graceDaysSql = `greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st
    WHERE st.branch_id=$1 AND st.key='policies'),0),0)`;

/** The personal details a member may take with them, for their own download and for the owner's privacy export. */
export const personalDataColumns = ["member_code", "first_name", "last_name", "phone", "email", "status"];
export const personalData = (m: Member) => [m.memberCode, m.firstName, m.lastName, m.phone, m.email, m.status];

/** The access status of member $2 of branch $1 on day $3. */
export const memberAccessSql = "forge.member_access_status($1,$2,$3)";

export async function memberAccess(
  context: Context,
  memberId: string,
  today: string,
  branchId = identify(context).branchId,
): Promise<string> {
  const result = await context.db.one<{ status: string }>(`SELECT ${memberAccessSql} AS status`, [
    branchId,
    memberId,
    today,
  ]);
  return result?.status ?? "none";
}
