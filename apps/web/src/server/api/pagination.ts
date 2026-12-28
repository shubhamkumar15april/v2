import { identify, type Context } from "./context";
import { Problem } from "../domain/problem";
import { safeEqual, signature } from "../platform/crypto";

export function ilikePattern(raw: string | null): string | null {
  if (raw == null) return null;
  if (raw.includes("\0")) {
    throw new Problem(400, "validation-error", "Invalid search query.");
  }
  const q = raw.trim().slice(0, 120);
  return q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
}

/** The position a signed cursor holds. `name` is for a read with two lists, each with its own cursor. */
export function decodeKeysetCursor<T extends Record<string, unknown>>(
  context: Context,
  filter: string,
  name = "cursor",
): T | null {
  const raw = context.query.get(name);
  if (!raw) return null;
  try {
    const [payload, signed, extra] = raw.split(".");
    if (!payload || !signed || extra || raw.length > 1400 || !safeEqual(signed, signature(payload))) {
      throw new Error();
    }
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      branch?: unknown;
      filter?: unknown;
      after?: unknown;
    };
    if (
      data.branch !== identify(context).branchId ||
      data.filter !== filter ||
      !data.after ||
      typeof data.after !== "object"
    ) {
      throw new Error();
    }
    return data.after as T;
  } catch {
    throw new Problem(400, "validation-error", "Malformed or filter-mismatched pagination cursor.");
  }
}

export function finalizeKeysetPage<Row, Cursor extends Record<string, unknown>>(
  rows: Row[],
  pageSize: number,
  context: Context,
  filter: string,
  toCursor: (last: Row) => Cursor,
): { items: Row[]; nextCursor: string | null } {
  const hasMore = rows.length > pageSize;
  if (hasMore) rows.pop();
  const last = rows.at(-1);
  if (!hasMore || !last) return { items: rows, nextCursor: null };
  const payload = Buffer.from(
    JSON.stringify({ branch: identify(context).branchId, filter, after: toCursor(last) }),
  ).toString("base64url");
  return { items: rows, nextCursor: `${payload}.${signature(payload)}` };
}
