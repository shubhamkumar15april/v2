import type { Context } from "../api/context";

const present = new Set<string>();

/**
 * Whether a table that a waiting migration adds is there. The live database gets its updates after the code, and a
 * statement that names a missing table would end the caller's transaction. A yes is remembered per process.
 */
export async function tableReady(context: Context, table: `forge.${string}`): Promise<boolean> {
  if (present.has(table)) return true;
  const row = await context.db.one<{ ready: boolean }>(`SELECT to_regclass('${table}') IS NOT NULL AS ready`);
  if (row?.ready === false) return false;
  present.add(table);
  return true;
}
