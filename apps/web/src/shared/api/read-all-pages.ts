import type { ApiPage } from "./use-api-read";

/** A branch with more rows than this many pages needs a search, not a longer list. */
const MAX_PAGES = 20;

/**
 * Follows the cursor to the end, for a picker: one that shows only the first page would hide a choice without saying so.
 * A list on screen uses `useApiPages` with "Load more" instead.
 */
export async function readAllPages<Row>(readPage: (cursor: string | null) => Promise<ApiPage<Row>>): Promise<Row[]> {
  const rows: Row[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const next: ApiPage<Row> = await readPage(cursor);
    rows.push(...next.items);
    cursor = next.nextCursor ?? null;
    if (!cursor) break;
  }
  return rows;
}
