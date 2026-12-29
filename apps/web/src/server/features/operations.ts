import { branch } from "../services/branches";
import { can } from "../domain/permissions";
import { desk, maintenanceAccess, management } from "../domain/access";
import {
  limit,
  queryKeys,
  choice,
  day,
  instant,
  integer,
  json,
  object,
  optional,
  string,
  type Data,
} from "../api/input";
import { askApproval, overLimit } from "../services/approvals";
import { audit } from "../services/audit";
import { conflict, forbidden, invalid, missing } from "../domain/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { gymDay } from "../domain/dates";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { idempotent } from "../services/idempotency";
import { recordExpense } from "../services/expenses";
import { moveStock, stockOnHand } from "../services/stock";

const queryDay = (context: Context, key: string) => {
  const value = context.query.get(key);
  return value ? day(value, key) : null;
};

async function expenses(context: Context) {
  queryKeys(context, ["from", "to", "category", "q", "cursor", "limit"]);
  const a = identify(context);
  const fromDay = queryDay(context, "from");
  const toDay = queryDay(context, "to");
  const category = context.query.get("category") || null;
  const q = ilikePattern(context.query.get("q"));
  const pageSize = limit(context);
  const filter = JSON.stringify(["expenses", fromDay, toDay, category, q]);
  const cursor = decodeKeysetCursor<{ expenseDate: string; createdAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ amountMinor: number; expenseDate: string; createdAt: string; id: string }>(
    `
    SELECT id,category,amount_minor::float8 AS "amountMinor",currency,expense_date AS "expenseDate",created_at AS "createdAt",supplier,reference,
      reverses_expense_id AS "reversesExpenseId",reversal_reason AS "reversalReason"
    FROM forge.expenses WHERE branch_id=$1 AND ($2::date IS NULL OR expense_date >= $2)
      AND ($3::date IS NULL OR expense_date <= $3) AND ($4::text IS NULL OR category=$4)
      AND ($5::text IS NULL OR (category||' '||supplier||' '||coalesce(reference,'')) ILIKE $5)
      AND ($6::date IS NULL OR (expense_date, created_at, id) < ($6::date, $7::timestamptz, $8::text))
    ORDER BY expense_date DESC,created_at DESC,id DESC LIMIT $9
  `,
    [
      a.branchId,
      fromDay,
      toDay,
      category,
      q,
      cursor?.expenseDate ?? null,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      pageSize + 1,
    ],
  );
  const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
    expenseDate: row.expenseDate,
    createdAt: row.createdAt,
    id: row.id,
  }));
  // F-08: the net total covers the whole filter, not just this page. A single page that is the whole result needs no
  // second query.
  const netTotalMinor =
    !cursor && !page.nextCursor
      ? page.items.reduce((sum, expense) => sum + expense.amountMinor, 0)
      : Number(
          (
            await context.db.one<{ total: string }>(
              `
    SELECT coalesce(sum(amount_minor),0)::text AS total
    FROM forge.expenses WHERE branch_id=$1 AND ($2::date IS NULL OR expense_date >= $2)
      AND ($3::date IS NULL OR expense_date <= $3) AND ($4::text IS NULL OR category=$4)
      AND ($5::text IS NULL OR (category||' '||supplier||' '||coalesce(reference,'')) ILIKE $5)
  `,
              [a.branchId, fromDay, toDay, category, q],
            )
          )?.total ?? "0",
        );
  return { items: page.items, netTotalMinor, nextCursor: page.nextCursor };
}

async function createExpense(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const b = await branch(context);
  const expense: AskedExpense = {
    category: string(input.category, "category", 100),
    amountMinor: integer(input.amountMinor, "amountMinor", 1),
    currency: b.currency,
    expenseDate: input.expenseDate ? day(input.expenseDate, "expenseDate") : gymDay(b.timeZone),
    supplier: string(input.supplier, "supplier"),
    reference: optional(input.reference, "reference", 128),
  };
  const write = async () => {
    if (await overLimit(context, "expense", expense.amountMinor, expense.currency)) {
      const approval = await askApproval(context, {
        kind: "expense",
        branchId: b.id,
        about: `${expense.category}, ${expense.supplier}`,
        reason: expense.reference,
        amountMinor: expense.amountMinor,
        currency: expense.currency,
        payload: { ...expense },
      });
      return { status: 202, body: { approval } };
    }
    const saved = await writeExpense(context, expense, a.userId);
    return { status: 201, location: `/expenses/${saved.id}`, body: saved };
  };
  // F-20: an Idempotency-Key makes a retried submit replay the first expense instead of recording it twice.
  if (context.request.headers.get("Idempotency-Key") === null) {
    return context.db.transaction(async () => {
      const { status, location, body } = await write();
      return location ? created(context, location, body) : context.respond(body, status);
    });
  }
  return idempotent(context, input, write);
}

interface AskedExpense {
  category: string;
  amountMinor: number;
  currency: string;
  expenseDate: string;
  supplier: string;
  reference: string | null;
}

async function writeExpense(context: Context, expense: AskedExpense, createdBy: string) {
  const { branchId } = identify(context);
  const expenseId = await recordExpense(context, { ...expense, branchId, createdBy });
  await audit(context, "expense.created", "expense", expenseId);
  const { category, amountMinor, currency, expenseDate } = expense;
  return { id: expenseId, category, amountMinor, currency, expenseDate };
}

/** An approved expense (features/approvals.ts), recorded for the person who asked. */
export async function expenseApproved(context: Context, expense: Data, requestedBy: string) {
  await writeExpense(context, expense as unknown as AskedExpense, requestedBy);
}

async function reverseExpense(context: Context) {
  const a = identify(context);
  const reason = string((await json(context)).reason, "reason", 300);
  return context.db.transaction(async () => {
    const originalId = context.params.id;
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      `expense:${a.branchId}:${originalId}`,
    ]);
    const original = await context.db.one<{
      category: string;
      amount_minor: string;
      currency: string;
      expense_date: string;
      supplier: string;
      reference: string | null;
      reverses_expense_id: string | null;
    }>("SELECT * FROM forge.expenses WHERE id=$1 AND branch_id=$2", [originalId, a.branchId]);
    if (!original) missing("Expense not found.");
    if (original.reverses_expense_id || BigInt(original.amount_minor) <= 0n)
      conflict("Only positive original expenses can be reversed.");
    if (await context.db.one("SELECT 1 FROM forge.expenses WHERE reverses_expense_id=$1", [originalId]))
      conflict("Expense is already reversed.");
    const { category, currency, expense_date: expenseDate, supplier, reference } = original;
    const expenseId = await recordExpense(context, {
      branchId: a.branchId,
      category,
      currency,
      expenseDate,
      supplier,
      reference,
      amountMinor: String(-BigInt(original.amount_minor)),
      reverses: { expenseId: originalId!, reason },
      createdBy: a.userId,
    });
    await audit(context, "expense.reversed", "expense", expenseId, { reversesExpenseId: originalId });
    return created(context, `/expenses/${expenseId}`, {
      id: expenseId,
      reversesExpenseId: originalId,
      amountMinor: -Number(original.amount_minor),
      reversalReason: reason,
    });
  });
}

async function inventory(context: Context) {
  queryKeys(context, ["q", "cursor", "limit"]);
  const a = identify(context);
  const q = ilikePattern(context.query.get("q"));
  const pageSize = limit(context, 100);
  const filter = JSON.stringify(["inventory", q]);
  const cursor = decodeKeysetCursor<{ name: string; id: string }>(context, filter);
  // sale_price_minor through to_jsonb: null, not an error, while the database does not have the column yet.
  const rows = await context.db.rows<{ name: string; id: string }>(
    `
    SELECT i.id,i.name,i.category,i.unit,i.reorder_threshold AS "reorderThreshold",i.supplier,
      i.unit_cost_minor::float8 AS "unitCostMinor",(to_jsonb(i)->>'sale_price_minor')::float8 AS "salePriceMinor",i.currency,i.version,on_hand.qty::float8 AS "onHand",
      CASE WHEN on_hand.qty<=0 THEN 'out' WHEN on_hand.qty<=i.reorder_threshold THEN 'low' ELSE 'ok' END AS status
    FROM forge.inventory_items i CROSS JOIN LATERAL (SELECT coalesce(sum(delta),0) AS qty
      FROM forge.inventory_movements WHERE item_id=i.id AND branch_id=i.branch_id) on_hand
    WHERE i.branch_id=$1
      AND ($2::text IS NULL OR (i.name||' '||i.category||' '||i.supplier) ILIKE $2)
      AND ($3::text IS NULL OR (i.name, i.id) > ($3::text, $4::text))
    ORDER BY i.name,i.id LIMIT $5
  `,
    [a.branchId, q, cursor?.name ?? null, cursor?.id ?? null, pageSize + 1],
  );
  return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ name: row.name, id: row.id }));
}

async function createInventory(context: Context) {
  const input = await json(context);
  const b = await branch(context);
  const name = string(input.name, "name");
  const inventoryId = id("invt");
  return context.db.transaction(async () => {
    await insert(context.db, "inventory_items", {
      id: inventoryId,
      branch_id: b.id,
      name,
      category: optional(input.category, "category", 100) ?? "General",
      unit: optional(input.unit, "unit", 32) ?? "pcs",
      reorder_threshold: integer(input.reorderThreshold, "reorderThreshold", 0, 2_147_483_647),
      supplier: optional(input.supplier, "supplier") ?? "",
      unit_cost_minor: integer(input.unitCostMinor, "unitCostMinor"),
      currency: b.currency,
      version: 1,
      created_at: new Date(),
    });
    await audit(context, "inventory.created", "inventory_item", inventoryId);
    return created(context, "/inventory", { id: inventoryId, name, onHand: 0, status: "out", version: 1 });
  });
}

async function moveInventory(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const delta = integer(input.delta, "delta", -2_147_483_648, 2_147_483_647);
  if (!delta) invalid("Inventory movement delta must be nonzero.");
  // WF-51: what a delivery cost is recorded with it, as an expense in the same transaction.
  const cost = input.cost == null ? null : object(input.cost);
  if (cost && delta < 0) invalid("Only stock coming in can have a cost.");
  const b = cost ? await branch(context) : null;
  const write = async () => {
    const item = await context.db.one<{ id: string; reorder_threshold: number; supplier: string }>(
      "SELECT id,reorder_threshold,supplier FROM forge.inventory_items WHERE id=$1 AND branch_id=$2 FOR UPDATE",
      [context.params.id, a.branchId],
    );
    if (!item) missing("Inventory item not found.");
    const stock = await stockOnHand(context, a.branchId, [item.id]);
    const { movementId, onHand } = await moveStock(context, {
      branchId: a.branchId,
      itemId: item.id,
      onHand: stock.get(item.id) ?? 0n,
      delta,
      reason: optional(input.reason, "reason", 64) ?? "count_adjustment",
      note: optional(input.note, "note", 300),
      createdBy: a.userId,
    });
    await audit(context, "inventory.movement", "inventory_item", item.id, { delta, onHand });
    let expenseId: string | null = null;
    if (cost && b) {
      const amountMinor = integer(cost.amountMinor, "amountMinor", 1);
      if (await overLimit(context, "expense", amountMinor, b.currency))
        conflict(
          "This cost needs a second person. Save the delivery without its cost, then add the cost under Expenses.",
          "approval-required",
        );
      expenseId = await recordExpense(context, {
        branchId: b.id,
        category: "Stock purchase",
        amountMinor,
        currency: b.currency,
        expenseDate: gymDay(b.timeZone),
        supplier: optional(cost.supplier, "supplier") ?? item.supplier,
        reference: optional(cost.reference, "reference", 128),
        createdBy: a.userId,
      });
      await audit(context, "expense.created", "expense", expenseId, { movementId });
    }
    return {
      movementId,
      expenseId,
      itemId: item.id,
      onHand,
      status: onHand === 0 ? "out" : onHand <= item.reorder_threshold ? "low" : "ok",
    };
  };
  // F-07: like expenses (F-20), an Idempotency-Key makes a retried submit replay the first movement.
  if (context.request.headers.get("Idempotency-Key") === null) {
    return context.db.transaction(async () => created(context, "/inventory", await write()));
  }
  return idempotent(context, input, async () => ({ status: 201, location: "/inventory", body: await write() }));
}

type Asset = { id: string; assetTag: string; name: string; location: string; status: string; version: number };
const assetFields = 'id,asset_tag AS "assetTag",name,location,status,version';
async function writeAsset(context: Context, edit: boolean) {
  const a = identify(context);
  const input = await json(context);
  return context.db.transaction(async () => {
    let item: Asset;
    if (edit) {
      const existing = await context.db.one<Asset>(
        `SELECT ${assetFields} FROM forge.assets WHERE id=$1 AND branch_id=$2 FOR UPDATE`,
        [context.params.id, a.branchId],
      );
      if (!existing) missing("Asset not found.");
      matchVersion(context, existing.version);
      item = {
        ...existing,
        version: existing.version + 1,
        name: input.name == null ? existing.name : string(input.name, "name"),
        location: input.location == null ? existing.location : (optional(input.location, "location") ?? ""),
        status:
          input.status == null
            ? existing.status
            : choice(input.status, "status", ["in_service", "out_of_service", "retired"]),
      };
      await context.db.rows("UPDATE forge.assets SET name=$2,location=$3,status=$4,version=$5 WHERE id=$1", [
        item.id,
        item.name,
        item.location,
        item.status,
        item.version,
      ]);
    } else {
      item = {
        id: id("ast"),
        assetTag: string(input.assetTag, "assetTag", 64),
        name: string(input.name, "name"),
        location: optional(input.location, "location") ?? "",
        status: "in_service",
        version: 1,
      };
      await insert(context.db, "assets", {
        id: item.id,
        branch_id: a.branchId,
        asset_tag: item.assetTag,
        name: item.name,
        location: item.location,
        status: item.status,
        version: 1,
        serial_number: optional(input.serialNumber, "serialNumber", 128),
        purchase_date: input.purchaseDate ? day(input.purchaseDate, "purchaseDate") : null,
        warranty_until: input.warrantyUntil ? day(input.warrantyUntil, "warrantyUntil") : null,
        created_at: new Date(),
      });
    }
    await audit(context, edit ? "asset.updated" : "asset.created", "asset", item.id);
    etag(context, item.version);
    return edit ? item : created(context, `/assets/${item.id}`, item);
  });
}

async function assignee(context: Context, input: unknown) {
  const userId = optional(input, "assigneeUserId", 64);
  if (
    userId &&
    !(await context.db.one(
      `
    SELECT 1 FROM forge.user_branches ub JOIN forge.users u ON u.id=ub.user_id
    WHERE ub.branch_id=$1 AND u.id=$2 AND u.status='active' AND u.role<>'member'
  `,
      [identify(context).branchId, userId],
    ))
  )
    invalid("Assignee must be an active staff user in this branch.");
  return userId;
}

async function createMaintenance(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const task = {
    id: id("mt"),
    assetId: string(input.assetId, "assetId", 64),
    description: string(input.description, "description", 500),
    dueOn: day(input.dueOn, "dueOn"),
    status: "open",
    version: 1,
  };
  return context.db.transaction(async () => {
    if (!(await context.db.one("SELECT 1 FROM forge.assets WHERE id=$1 AND branch_id=$2", [task.assetId, a.branchId])))
      missing("Asset not found.");
    await insert(context.db, "maintenance_tasks", {
      id: task.id,
      branch_id: a.branchId,
      asset_id: task.assetId,
      description: task.description,
      due_on: task.dueOn,
      status: task.status,
      version: task.version,
      assignee_user_id: await assignee(context, input.assigneeUserId),
      created_by: a.userId,
      created_at: new Date(),
    });
    await audit(context, "maintenance.created", "maintenance_task", task.id);
    return created(context, "/maintenance", task);
  });
}

async function editMaintenance(context: Context) {
  const a = identify(context);
  const input = await json(context);
  return context.db.transaction(async () => {
    const task = await context.db.one<{ id: string; version: number; status: string; assignee_user_id: string | null }>(
      `
      SELECT id,version,status,assignee_user_id FROM forge.maintenance_tasks WHERE id=$1 AND branch_id=$2 FOR UPDATE
    `,
      [context.params.id, a.branchId],
    );
    if (!task) missing("Maintenance task not found.");
    if (!can(a, "assets.manage") && a.userId !== task.assignee_user_id) {
      forbidden("Only management or the assigned trainer may update maintenance tasks.");
    }
    matchVersion(context, task.version);
    const status = input.status == null ? task.status : choice(input.status, "status", ["open", "in_progress", "done"]);
    const target =
      input.assigneeUserId != null && can(a, "assets.manage")
        ? await assignee(context, input.assigneeUserId)
        : task.assignee_user_id;
    await context.db.rows(
      `
      UPDATE forge.maintenance_tasks SET status=$2::text,assignee_user_id=$3,version=version+1,
        completed_at=CASE WHEN $2::text='done' THEN coalesce(completed_at,now()) END WHERE id=$1
    `,
      [task.id, status, target],
    );
    await audit(context, "maintenance.updated", "maintenance_task", task.id, { status });
    etag(context, task.version + 1);
    return { id: task.id, status, assigneeUserId: target, version: task.version + 1 };
  });
}

async function createAnnouncement(context: Context) {
  const a = identify(context);
  const input = await json(context);
  return context.db.transaction(async () => {
    const record = {
      id: id("ann"),
      title: string(input.title, "title"),
      audience: choice(input.audience, "audience", ["all_staff", "trainers", "members"]),
      publishAt: instant(input.publishAt, "publishAt"),
      version: 1,
    };
    const expires = input.expiresAt ? instant(input.expiresAt, "expiresAt") : null;
    if (expires && expires <= record.publishAt) invalid("expiresAt must be after publishAt.");
    await insert(context.db, "announcements", {
      id: record.id,
      branch_id: a.branchId,
      title: record.title,
      body: string(input.body, "body", 4000),
      audience: record.audience,
      publish_at: record.publishAt,
      expires_at: expires,
      version: 1,
      created_by: a.userId,
      created_at: new Date(),
    });
    await audit(context, "announcement.created", "announcement", record.id);
    return created(context, "/announcements", record);
  });
}

export const operationRoutes: Route[] = [
  { method: "GET", path: "/expenses", access: management, handler: expenses },
  { method: "POST", path: "/expenses", access: management, handler: createExpense },
  { method: "POST", path: "/expenses/{id}/void", access: management, handler: reverseExpense },
  { method: "GET", path: "/inventory", access: desk, handler: inventory },
  { method: "POST", path: "/inventory", access: management, handler: createInventory },
  { method: "POST", path: "/inventory/{id}/movements", access: management, handler: moveInventory },
  {
    method: "GET",
    path: "/assets",
    access: maintenanceAccess,
    async handler(context) {
      queryKeys(context, ["cursor", "limit"]);
      const pageSize = limit(context, 100, 200);
      const filter = JSON.stringify(["assets"]);
      const after = decodeKeysetCursor<{ assetTag: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ assetTag: string; id: string }>(
        `SELECT ${assetFields},serial_number AS "serialNumber" FROM forge.assets
         WHERE branch_id=$1 AND ($2::text IS NULL OR (asset_tag,id) > ($2::text,$3::text)) ORDER BY asset_tag,id LIMIT $4`,
        [identify(context).branchId, after?.assetTag ?? null, after?.id ?? null, pageSize + 1],
      );
      return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ assetTag: row.assetTag, id: row.id }));
    },
  },
  { method: "POST", path: "/assets", access: management, handler: (context) => writeAsset(context, false) },
  { method: "PATCH", path: "/assets/{id}", access: management, handler: (context) => writeAsset(context, true) },
  {
    method: "GET",
    path: "/maintenance",
    access: maintenanceAccess,
    // Unfinished tasks first: a branch with many finished ones must still see what is due.
    async handler(context) {
      queryKeys(context, ["cursor", "limit"]);
      const b = await branch(context);
      const pageSize = limit(context, 100, 200);
      const filter = JSON.stringify(["maintenance"]);
      const after = decodeKeysetCursor<{ done: boolean; dueOn: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ id: string; dueOn: string; status: string }>(
        `
      SELECT id,asset_id AS "assetId",description,due_on AS "dueOn",status,assignee_user_id AS "assigneeUserId",
        status<>'done' AND due_on<$2 AS overdue,version FROM forge.maintenance_tasks
      WHERE branch_id=$1 AND ($3::bool IS NULL OR (status='done', due_on, id) > ($3::bool, $4::date, $5::text))
      ORDER BY status='done',due_on,id LIMIT $6
    `,
        [b.id, gymDay(b.timeZone), after?.done ?? null, after?.dueOn ?? null, after?.id ?? null, pageSize + 1],
      );
      return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
        done: row.status === "done",
        dueOn: row.dueOn,
        id: row.id,
      }));
    },
  },
  { method: "POST", path: "/maintenance", access: management, handler: createMaintenance },
  { method: "PATCH", path: "/maintenance/{id}", access: maintenanceAccess, handler: editMaintenance },
  {
    method: "GET",
    path: "/announcements",
    access: "session",
    async handler(context) {
      queryKeys(context, ["cursor", "limit"]);
      const a = identify(context);
      const pageSize = limit(context, 100);
      const filter = JSON.stringify(["announcements"]);
      const after = decodeKeysetCursor<{ publishAt: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ publishAt: Date; id: string }>(
        `
      SELECT id,title,body,audience,publish_at AS "publishAt",expires_at AS "expiresAt",version
      FROM forge.announcements WHERE branch_id=$1 AND (
        $2::text IN ('owner','manager') OR (publish_at<=now() AND (expires_at IS NULL OR expires_at>now())
          AND (audience='members' OR ($2='trainer' AND audience='trainers') OR ($2<>'member' AND audience='all_staff')))
      ) AND ($3::timestamptz IS NULL OR date_trunc('milliseconds',publish_at) < $3::timestamptz
        OR (date_trunc('milliseconds',publish_at) = $3::timestamptz AND id > $4::text))
      ORDER BY date_trunc('milliseconds',publish_at) DESC,id LIMIT $5
    `,
        [a.branchId, a.role, after?.publishAt ?? null, after?.id ?? null, pageSize + 1],
      );
      return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
        publishAt: row.publishAt.toISOString(),
        id: row.id,
      }));
    },
  },
  {
    method: "POST",
    path: "/announcements",
    access: management,
    handler: createAnnouncement,
  },
];
