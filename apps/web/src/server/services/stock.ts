import type { Context } from "../api/context";
import { conflict, invalid } from "../domain/problem";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";

/** Stock is never stored: it is the sum of an item's movements. Lock the items first, so nobody changes it meanwhile. */
export async function stockOnHand(
  context: Pick<Context, "db">,
  branchId: string,
  itemIds: readonly string[],
): Promise<Map<string, bigint>> {
  const rows = await context.db.rows<{ item_id: string; qty: string }>(
    `SELECT item_id,coalesce(sum(delta),0)::text AS qty FROM forge.inventory_movements
     WHERE branch_id=$1 AND item_id=ANY($2::text[]) GROUP BY item_id`,
    [branchId, itemIds],
  );
  return new Map(rows.map((row) => [row.item_id, BigInt(row.qty)]));
}

interface Movement {
  branchId: string;
  itemId: string;
  /** What `stockOnHand` said, before this movement. */
  onHand: bigint;
  delta: number;
  reason: string;
  note: string | null;
  createdBy: string;
}

/**
 * Moves stock in or out: a delivery, a count or a sale. The one place that writes a movement, so stock can never go
 * below zero whichever way it moves. Returns what is left. In .NET: IStockLedger.MoveAsync.
 */
export async function moveStock(context: Pick<Context, "db">, movement: Movement, refusal?: string) {
  const adjusted = movement.onHand + BigInt(movement.delta);
  if (adjusted < 0n) conflict(refusal ?? "Inventory movement would make stock negative.", "negative-stock");
  if (adjusted > BigInt(Number.MAX_SAFE_INTEGER)) invalid("Inventory movement exceeds the supported stock range.");
  const movementId = id("imv");
  await insert(context.db, "inventory_movements", {
    id: movementId,
    branch_id: movement.branchId,
    item_id: movement.itemId,
    delta: movement.delta,
    reason: movement.reason,
    note: movement.note,
    created_by: movement.createdBy,
    created_at: new Date(),
  });
  return { movementId, onHand: Number(adjusted) };
}
