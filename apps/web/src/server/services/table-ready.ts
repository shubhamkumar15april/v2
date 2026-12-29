import type { Context } from "../api/context";

const present = new Set<string>();

/**
 * Whether a table that a waiting migration adds is there. The live database gets its updates after the code, and a
 * statement that names a missing table would end the caller's transaction. A yes is remembered per process.
 */
export async function tableReady(context: Pick<Context, "db">, table: `forge.${string}`): Promise<boolean> {
  if (present.has(table)) return true;
  const row = await context.db.one<{ ready: boolean }>(`SELECT to_regclass('${table}') IS NOT NULL AS ready`);
  if (row?.ready === false) return false;
  present.add(table);
  return true;
}

/** The same for a column; false too when the whole table is missing. The name may stand in any statement of the caller's own, as a boolean expression. */
export const columnReadySql = (table: `forge.${string}`, column: string) =>
  `EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('${table}') AND attname='${column}' AND NOT attisdropped)`;

export async function columnReady(
  context: Pick<Context, "db">,
  table: `forge.${string}`,
  column: string,
): Promise<boolean> {
  const name = `${table}.${column}`;
  if (present.has(name)) return true;
  const row = await context.db.one<{ ready: boolean }>(`SELECT ${columnReadySql(table, column)} AS ready`);
  if (row?.ready !== true) return false;
  present.add(name);
  return true;
}
