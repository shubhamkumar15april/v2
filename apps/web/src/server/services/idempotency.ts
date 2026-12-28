import { apiPrefix } from "../api/paths";
import { conflict, Problem } from "../domain/problem";
import { hash } from "../platform/crypto";
import { identify, type Context } from "../api/context";
import { type Data } from "../api/input";

function canonical(input: unknown): string {
  if (Array.isArray(input)) return `[${input.map(canonical).join(",")}]`;
  if (typeof input === "object" && input !== null) {
    const data = input as Data;
    return `{${Object.keys(data)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(data[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(input);
}

export async function idempotent(
  context: Context,
  payload: Data,
  action: () => Promise<{ body: unknown; status: number; location?: string }>,
): Promise<Response> {
  const actor = identify(context);
  const key = context.request.headers.get("Idempotency-Key")?.trim();
  if (!key || key.length > 128)
    throw new Problem(400, "validation-error", "A valid Idempotency-Key header is required.");
  const scope = [actor.branchId, actor.userId, key];
  const fingerprint = hash(`${context.request.method}|${context.request.nextUrl.pathname}|${canonical(payload)}`);
  const result = await context.db.transaction(async () => {
    const first = await context.db.one(
      `
      INSERT INTO forge.idempotency_records (branch_id,user_id,key,request_hash,status,created_at,expires_at)
      VALUES ($1,$2,$3,$4,'in_progress',now(),now()+interval '24 hours') ON CONFLICT DO NOTHING RETURNING 1
    `,
      [...scope, fingerprint],
    );
    // Only a repeated key has an earlier answer to look up.
    const existing = first
      ? undefined
      : await context.db.one<{
          status: string;
          request_hash: string;
          response_status: number;
          response_body: unknown;
          current: boolean;
        }>(
          `
      SELECT status,request_hash,response_status,response_body,expires_at>now() AS current
      FROM forge.idempotency_records WHERE branch_id=$1 AND user_id=$2 AND key=$3 FOR UPDATE
    `,
          scope,
        );
    if (existing?.current && existing.request_hash !== fingerprint) {
      conflict("Idempotency-Key reused with a different request payload.", "idempotency-conflict");
    }
    if (existing?.current && existing.status === "completed") {
      return { body: existing.response_body, status: existing.response_status };
    }
    const response = await action();
    await context.db.rows(
      `
      UPDATE forge.idempotency_records SET request_hash=$4,status='completed',response_status=$5,response_body=$6::jsonb,
        expires_at=now()+interval '24 hours' WHERE branch_id=$1 AND user_id=$2 AND key=$3
    `,
      [...scope, fingerprint, response.status, JSON.stringify(response.body)],
    );
    return response;
  });
  if ("location" in result && result.location) context.headers.set("Location", `${apiPrefix}${result.location}`);
  return context.respond(result.body, result.status);
}
