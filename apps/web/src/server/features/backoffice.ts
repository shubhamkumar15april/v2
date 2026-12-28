// Back-office workflows added from the workflow specification (docs/audit/WORKFLOWS.md, round 8):
// WF-43 staff shifts, WF-57/58 daily opening and closing (cash desk), WF-50 product sale.
import { branch } from "../services/branches";
import { desk, management, staff } from "../domain/access";
import { choice, instant, integer, json, limit, object, optional, queryKeys, string, type Data } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { audit } from "../services/audit";
import { idempotent } from "../services/idempotency";
import { conflict, invalid, missing } from "../domain/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { addDays, gymDay } from "../domain/dates";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { member } from "../services/member-records";
import { recordInvoice } from "./billing";

// ---- WF-43 staff shifts -------------------------------------------------------------------------

const shiftFields = `s.id,s.user_id AS "userId",u.display_name AS "userName",u.role,s.starts_at AS "startsAt",
  s.ends_at AS "endsAt",s.note,s.created_by AS "createdBy",s.created_at AS "createdAt"`;

async function listShifts(context: Context) {
  queryKeys(context, ["from", "to", "cursor", "limit"]);
  const a = identify(context);
  const fromRaw = context.query.get("from");
  const toRaw = context.query.get("to");
  const from = fromRaw ? instant(fromRaw, "from") : new Date(Date.now() - 86_400_000).toISOString();
  const to = toRaw ? instant(toRaw, "to") : new Date(Date.parse(from) + 14 * 86_400_000).toISOString();
  if (Date.parse(to) <= Date.parse(from)) invalid("to must be after from.");
  if (Date.parse(to) - Date.parse(from) > 62 * 86_400_000) invalid("A shift range can cover at most 62 days.");
  const pageSize = limit(context, 100, 200);
  const filter = JSON.stringify(["shifts", fromRaw, toRaw]);
  const after = decodeKeysetCursor<{ startsAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ startsAt: Date; id: string }>(
    `SELECT ${shiftFields} FROM forge.staff_shifts s JOIN forge.users u ON u.id=s.user_id
     WHERE s.branch_id=$1 AND s.ends_at>$2 AND s.starts_at<$3
       AND ($4::timestamptz IS NULL OR (date_trunc('milliseconds',s.starts_at),s.id) > ($4::timestamptz,$5::text))
     ORDER BY date_trunc('milliseconds',s.starts_at),s.id LIMIT $6`,
    [a.branchId, from, to, after?.startsAt ?? null, after?.id ?? null, pageSize + 1],
  );
  const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
    startsAt: row.startsAt.toISOString(),
    id: row.id,
  }));
  return { from, to, ...page };
}

async function createShift(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const userId = string(input.userId, "userId", 64);
  const startsAt = instant(input.startsAt, "startsAt");
  const endsAt = instant(input.endsAt, "endsAt");
  const note = optional(input.note, "note", 200);
  if (Date.parse(endsAt) <= Date.parse(startsAt)) invalid("endsAt must be after startsAt.");
  if (Date.parse(endsAt) - Date.parse(startsAt) > 16 * 3_600_000) invalid("A shift can last at most 16 hours.");
  const row = await context.db.transaction(async () => {
    const user = await context.db.one(
      `SELECT 1 FROM forge.users u JOIN forge.user_branches ub ON ub.user_id=u.id AND ub.branch_id=$2
       WHERE u.id=$1 AND u.status='active' AND u.role IN ('owner','manager','reception','trainer')`,
      [userId, a.branchId],
    );
    if (!user) invalid("userId must be an active staff member of this branch.");
    const shiftId = id("shf");
    // excl_staff_shifts_overlap turns an overlapping shift into a 409.
    await insert(context.db, "staff_shifts", {
      id: shiftId,
      branch_id: a.branchId,
      user_id: userId,
      starts_at: startsAt,
      ends_at: endsAt,
      note,
      created_by: a.userId,
      created_at: new Date(),
    });
    await audit(context, "shift.created", "staff_shift", shiftId, { userId, startsAt, endsAt });
    return context.db.one<{ id: string }>(
      `SELECT ${shiftFields} FROM forge.staff_shifts s JOIN forge.users u ON u.id=s.user_id WHERE s.id=$1`,
      [shiftId],
    );
  });
  return created(context, `/shifts/${row?.id}`, row);
}

async function deleteShift(context: Context) {
  const a = identify(context);
  await context.db.transaction(async () => {
    // No FOR UPDATE: forge_runtime cannot update staff_shifts, and a row lock needs that right. The delete itself
    // tells whether another request was first.
    const shift = await context.db.one<{ id: string; user_id: string; ends_at: Date }>(
      "SELECT id,user_id,ends_at FROM forge.staff_shifts WHERE id=$1 AND branch_id=$2",
      [context.params.id, a.branchId],
    );
    if (!shift) missing("Shift not found.");
    if (shift.ends_at <= new Date()) conflict("A shift that has ended cannot be deleted.");
    const deleted = await context.db.rows("DELETE FROM forge.staff_shifts WHERE id=$1 AND branch_id=$2 RETURNING id", [
      shift.id,
      a.branchId,
    ]);
    if (deleted.length === 0) missing("Shift not found.");
    await audit(context, "shift.deleted", "staff_shift", shift.id, { userId: shift.user_id });
  });
  return context.respond(undefined, 204);
}

// ---- WF-57/58 cash desk -------------------------------------------------------------------------

interface CashSession {
  id: string;
  status: string;
  currency: string;
  opening_float_minor: string;
  opened_by: string;
  opened_at: Date;
  cash_in_minor: string | null;
  cash_out_minor: string | null;
  expected_minor: string | null;
  counted_minor: string | null;
  variance_minor: string | null;
  close_note: string | null;
  closed_by: string | null;
  closed_at: Date | null;
}

/** Cash received and cash refunded (refunds of cash payments) in the branch between two instants. */
async function cashMovements(context: Context, branchId: string, from: Date, to: Date) {
  const row = await context.db.one<{ cash_in: string; cash_out: string }>(
    `SELECT
       (SELECT coalesce(sum(p.amount_minor),0) FROM forge.payments p
         WHERE p.branch_id=$1 AND p.method='cash' AND p.received_at>=$2 AND p.received_at<$3)::text AS cash_in,
       (SELECT coalesce(sum(r.amount_minor),0) FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id
         WHERE r.branch_id=$1 AND p.method='cash' AND r.created_at>=$2 AND r.created_at<$3)::text AS cash_out`,
    [branchId, from, to],
  );
  return { cashIn: Number(row?.cash_in ?? 0), cashOut: Number(row?.cash_out ?? 0) };
}

function cashView(row: CashSession, live?: { cashIn: number; cashOut: number }) {
  const float = Number(row.opening_float_minor);
  const cashIn = live ? live.cashIn : Number(row.cash_in_minor ?? 0);
  const cashOut = live ? live.cashOut : Number(row.cash_out_minor ?? 0);
  return {
    id: row.id,
    status: row.status,
    currency: row.currency,
    openingFloatMinor: float,
    openedBy: row.opened_by,
    openedAt: row.opened_at.toISOString(),
    cashInMinor: cashIn,
    cashOutMinor: cashOut,
    expectedMinor: live ? float + cashIn - cashOut : Number(row.expected_minor ?? 0),
    countedMinor: row.counted_minor == null ? null : Number(row.counted_minor),
    varianceMinor: row.variance_minor == null ? null : Number(row.variance_minor),
    closeNote: row.close_note,
    closedBy: row.closed_by,
    closedAt: row.closed_at ? row.closed_at.toISOString() : null,
  };
}

async function cashDesk(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const rows = await context.db.rows<CashSession>(
    "SELECT * FROM forge.cash_sessions WHERE branch_id=$1 ORDER BY opened_at DESC,id LIMIT 15",
    [a.branchId],
  );
  const open = rows.find((row) => row.status === "open");
  const current = open ? cashView(open, await cashMovements(context, a.branchId, open.opened_at, new Date())) : null;
  return { current, recent: rows.filter((row) => row.status === "closed").map((row) => cashView(row)) };
}

async function openCash(context: Context, input: Data) {
  const a = identify(context);
  const float = integer(input.openingFloatMinor, "openingFloatMinor", 0, 1_000_000_000);
  const b = await branch(context);
  const row = await context.db.transaction(async () => {
    const existing = await context.db.one(
      "SELECT 1 FROM forge.cash_sessions WHERE branch_id=$1 AND status='open' FOR UPDATE",
      [b.id],
    );
    if (existing) conflict("The cash desk is already open.", "cash-session-open");
    const sessionId = id("csh");
    await insert(context.db, "cash_sessions", {
      id: sessionId,
      branch_id: b.id,
      status: "open",
      currency: b.currency,
      opening_float_minor: float,
      opened_by: a.userId,
      opened_at: new Date(),
    });
    await audit(context, "cash.opened", "cash_session", sessionId, { openingFloatMinor: float });
    return context.db.one<CashSession>("SELECT * FROM forge.cash_sessions WHERE id=$1", [sessionId]);
  });
  if (!row) throw new Error("Cash session was not created");
  return cashView(row, { cashIn: 0, cashOut: 0 });
}

async function closeCash(context: Context, input: Data) {
  const a = identify(context);
  const counted = integer(input.countedMinor, "countedMinor", 0, 10_000_000_000);
  const note = optional(input.note, "note", 500);
  return context.db.transaction(async () => {
    const open = await context.db.one<CashSession>(
      "SELECT * FROM forge.cash_sessions WHERE branch_id=$1 AND status='open' FOR UPDATE",
      [a.branchId],
    );
    if (!open) conflict("The cash desk is not open.", "cash-session-closed");
    const closedAt = new Date();
    const live = await cashMovements(context, a.branchId, open.opened_at, closedAt);
    const expected = Number(open.opening_float_minor) + live.cashIn - live.cashOut;
    const variance = counted - expected;
    if (variance !== 0 && !note) invalid("note is required when the counted cash differs from the expected cash.");
    await context.db.rows(
      `UPDATE forge.cash_sessions SET status='closed',cash_in_minor=$2,cash_out_minor=$3,expected_minor=$4,
         counted_minor=$5,variance_minor=$6,close_note=$7,closed_by=$8,closed_at=$9 WHERE id=$1`,
      [open.id, live.cashIn, live.cashOut, expected, counted, variance, note, a.userId, closedAt],
    );
    await audit(context, "cash.closed", "cash_session", open.id, { expected, counted, variance });
    const row = await context.db.one<CashSession>("SELECT * FROM forge.cash_sessions WHERE id=$1", [open.id]);
    if (!row) throw new Error("Cash session disappeared");
    return cashView(row);
  });
}

// ---- WF-50 product sale -------------------------------------------------------------------------

/** PUT /cash-desk: `status: "open"` with the opening float, or `status: "closed"` with the counted cash. */
async function setCashDesk(context: Context) {
  const input = await json(context);
  return choice(input.status, "status", ["open", "closed"]) === "open"
    ? openCash(context, input)
    : closeCash(context, input);
}

async function setSalePrice(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const price = input.salePriceMinor == null ? null : integer(input.salePriceMinor, "salePriceMinor", 0, 1_000_000_000);
  return context.db.transaction(async () => {
    const item = await context.db.one<{ id: string; sale_price_minor: string | null; version: number }>(
      "SELECT id,sale_price_minor,version FROM forge.inventory_items WHERE id=$1 AND branch_id=$2 FOR UPDATE",
      [context.params.id, a.branchId],
    );
    if (!item) missing("Inventory item not found.");
    matchVersion(context, item.version);
    await context.db.rows("UPDATE forge.inventory_items SET sale_price_minor=$2,version=version+1 WHERE id=$1", [
      item.id,
      price,
    ]);
    etag(context, item.version + 1);
    await audit(context, "inventory.sale_price", "inventory_item", item.id, {
      from: item.sale_price_minor == null ? null : Number(item.sale_price_minor),
      to: price,
    });
    return { itemId: item.id, salePriceMinor: price };
  });
}

async function createSale(context: Context) {
  const input = await json(context);
  const memberId = string(input.memberId, "memberId", 64);
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 50)
    invalid("A sale requires between 1 and 50 lines.");
  const requested = input.lines.map((raw) => {
    const line = object(raw);
    return { itemId: string(line.itemId, "itemId", 64), quantity: integer(line.quantity, "quantity", 1, 1000) };
  });
  const quantities = new Map<string, number>();
  for (const line of requested) quantities.set(line.itemId, (quantities.get(line.itemId) ?? 0) + line.quantity);
  const itemIds = [...quantities.keys()].sort();
  const b = await branch(context);
  const a = identify(context);
  const today = gymDay(b.timeZone);
  return idempotent(context, input, async () => {
    const m = await member(context, memberId, { active: true });
    const items = await context.db.rows<{
      id: string;
      name: string;
      sale_price_minor: string | null;
      currency: string;
    }>(
      `SELECT id,name,sale_price_minor,currency FROM forge.inventory_items
       WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE`,
      [b.id, itemIds],
    );
    if (items.length !== itemIds.length) missing("Inventory item not found.");
    const stock = await context.db.rows<{ item_id: string; qty: string }>(
      `SELECT item_id,coalesce(sum(delta),0)::text AS qty FROM forge.inventory_movements
       WHERE branch_id=$1 AND item_id=ANY($2::text[]) GROUP BY item_id`,
      [b.id, itemIds],
    );
    const onHand = new Map(stock.map((row) => [row.item_id, Number(row.qty)]));
    for (const item of items) {
      if (item.sale_price_minor == null) conflict(`${item.name} has no sale price.`, "not-for-sale");
      if (item.currency !== b.currency) conflict(`${item.name} is priced in another currency.`);
      if ((onHand.get(item.id) ?? 0) < (quantities.get(item.id) ?? 0))
        conflict(`Not enough ${item.name} in stock.`, "negative-stock");
    }
    const byId = new Map(items.map((item) => [item.id, item]));
    const invoice = await recordInvoice(
      context,
      b,
      m.id,
      today,
      addDays(today, 7),
      itemIds.map((itemId) => {
        const item = byId.get(itemId)!;
        return {
          description: item.name,
          quantity: quantities.get(itemId)!,
          unitPriceMinor: Number(item.sale_price_minor),
          planVersionId: null,
        };
      }),
    );
    const now = new Date();
    for (const itemId of itemIds) {
      await insert(context.db, "inventory_movements", {
        id: id("imv"),
        branch_id: b.id,
        item_id: itemId,
        delta: -quantities.get(itemId)!,
        reason: "sale",
        note: invoice.number,
        created_by: a.userId,
        created_at: now,
      });
    }
    await audit(context, "sale.created", "invoice", invoice.id, {
      memberId: m.id,
      lines: itemIds.map((itemId) => ({ itemId, quantity: quantities.get(itemId) })),
    });
    return { status: 201, location: `/invoices/${invoice.id}`, body: { invoice, memberId: m.id } };
  });
}

export const backOfficeRoutes: Route[] = [
  { method: "GET", path: "/shifts", access: staff, handler: listShifts },
  { method: "POST", path: "/shifts", access: management, handler: createShift },
  { method: "DELETE", path: "/shifts/{id}", access: management, handler: deleteShift },
  { method: "GET", path: "/cash-desk", access: desk, handler: cashDesk },
  { method: "PUT", path: "/cash-desk", access: desk, handler: setCashDesk },
  { method: "PUT", path: "/inventory/{id}/sale-price", access: management, handler: setSalePrice },
  { method: "POST", path: "/sales", access: desk, handler: createSale },
];
