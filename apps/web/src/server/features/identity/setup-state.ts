import "server-only";
import type { Database } from "../../platform/postgres";

// Setup runs once and a branch is never deleted, so "set up" is remembered for the life of the process. Signed-out
// session probes then stay off the database, and only a server that is not set up yet has to ask it.
let known = false;

export const isKnownSetUp = () => known;

export async function isSetUp(db: Database): Promise<boolean> {
  known ||= !!(await db.one("SELECT 1 FROM forge.branches LIMIT 1"));
  return known;
}

export function forgetSetUp() {
  known = false;
}
