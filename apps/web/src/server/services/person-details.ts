import type { Context } from "../api/context";
import { choice, day, object, optional } from "../api/input";
import { conflict, invalid } from "../domain/problem";

/**
 * The optional details of a member or an enquiry (`details` on forge.members and forge.leads). Fields that were not
 * given are left out of the stored object and read back as null.
 */
export interface PersonDetails {
  dateOfBirth: string | null;
  gender: string | null;
  address: string | null;
  relativeName: string | null;
  relativeRelation: string | null;
  emergencyName: string | null;
  emergencyRelation: string | null;
  emergencyPhone: string | null;
  goal: string | null;
}

const earliestBirth = "1900-01-01";

/** Reads `details` as `to_jsonb(row)->'details'` returns it: null while the column is not there yet. */
export function personDetails(stored: Partial<PersonDetails> | null): PersonDetails | null {
  if (!stored) return null;
  return {
    dateOfBirth: stored.dateOfBirth ?? null,
    gender: stored.gender ?? null,
    address: stored.address ?? null,
    relativeName: stored.relativeName ?? null,
    relativeRelation: stored.relativeRelation ?? null,
    emergencyName: stored.emergencyName ?? null,
    emergencyRelation: stored.emergencyRelation ?? null,
    emergencyPhone: stored.emergencyPhone ?? null,
    goal: stored.goal ?? null,
  };
}

/** Checks the `details` of a request; null when they were left out, which changes nothing. */
export function readPersonDetails(
  raw: unknown,
  today: string,
  normalizePhone: (value: string) => string | null,
): PersonDetails | null {
  if (raw == null) return null;
  const input = object(raw);
  const dateOfBirth = input.dateOfBirth ? day(input.dateOfBirth, "dateOfBirth") : null;
  if (dateOfBirth && (dateOfBirth < earliestBirth || dateOfBirth > today))
    invalid("Date of birth must be in the past.");
  return {
    dateOfBirth,
    gender: input.gender ? choice(input.gender, "gender", ["female", "male", "other"]) : null,
    address: optional(input.address, "address", 300),
    relativeName: optional(input.relativeName, "relativeName", 120),
    relativeRelation: optional(input.relativeRelation, "relativeRelation", 40),
    emergencyName: optional(input.emergencyName, "emergencyName", 120),
    emergencyRelation: optional(input.emergencyRelation, "emergencyRelation", 40),
    emergencyPhone: emergencyPhone(optional(input.emergencyPhone, "emergencyPhone", 80), normalizePhone),
    goal: optional(input.goal, "goal", 200),
  };
}

function emergencyPhone(value: string | null, normalizePhone: (value: string) => string | null): string | null {
  try {
    return value && normalizePhone(value);
  } catch {
    return invalid("The emergency contact's mobile number is not valid.");
  }
}

async function columnReady(context: Context): Promise<boolean> {
  const row = await context.db.one<{ ready: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='forge.members'::regclass AND attname='details'
      AND NOT attisdropped) AS ready`,
    [],
  );
  return row?.ready === true;
}

/** Stores checked details on a record written in the same transaction. Null changes nothing. */
export async function savePersonDetails(
  context: Context,
  table: "members" | "leads",
  recordId: string,
  details: PersonDetails | null,
): Promise<void> {
  if (!details) return;
  const given = Object.fromEntries(Object.entries(details).filter(([, value]) => value !== null));
  if (!(await columnReady(context))) {
    if (Object.keys(given).length === 0) return;
    conflict(
      "The extra details (date of birth, address, emergency contact and so on) need the latest database update first. Leave them empty to save without them.",
    );
  }
  await context.db.rows(`UPDATE forge.${table} SET details=$2::jsonb WHERE id=$1`, [recordId, JSON.stringify(given)]);
}

/** Anonymizing: empties the details of the member and of the enquiry they came from. */
export async function clearPersonDetails(context: Context, branchId: string, memberId: string): Promise<void> {
  if (!(await columnReady(context))) return;
  await context.db.rows("UPDATE forge.members SET details='{}' WHERE id=$1", [memberId]);
  await context.db.rows("UPDATE forge.leads SET details='{}' WHERE branch_id=$1 AND converted_member_id=$2", [
    branchId,
    memberId,
  ]);
}
