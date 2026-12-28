import { createHmac } from "node:crypto";
import { management, owners } from "../domain/access";
import { audit } from "../services/audit";
import { conflict, invalid, missing, Problem } from "../domain/problem";
import { identify, type Context, type Route } from "../api/context";
import { integer, json } from "../api/input";
import { idempotent } from "../services/idempotency";
import { createSupabaseFetch } from "../platform/supabase-fetch";
import { throttle } from "./identity/credentials";

const fileLimit = 5 * 1024 * 1024;
const wireLimit = fileLimit + 65536;

async function previewImport(context: Context) {
  const session = identify(context);
  const secret = process.env.FORGE_IMPORT_SECRET;
  const endpoint = process.env.SUPABASE_URL;
  if (!endpoint || !secret) throw new Problem(503, "service-unavailable", "CSV import is not configured.");
  const isForm = !!context.request.headers.get("content-type")?.startsWith("multipart/form-data;");
  const limit = isForm ? wireLimit : fileLimit;
  if (!context.request.body) invalid("CSV file upload required.");
  if (Number(context.request.headers.get("content-length")) > limit) invalid("CSV exceeds 5 MiB limit.");
  await throttle(context, "import-preview", session.userId, 10, "global");
  let size = 0;
  let exceeded = false;
  const body = context.request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > limit) {
          exceeded = true;
          controller.error(new Error("CSV import exceeded size limit"));
        } else controller.enqueue(chunk);
      },
    }),
  );
  const now = Date.now().toString();
  const signature = createHmac("sha256", secret).update(`${session.branchId}:${session.userId}:${now}`).digest("hex");
  const headers = new Headers({
    "Content-Type": context.request.headers.get("content-type") ?? "text/csv",
    "X-Forge-Branch": session.branchId,
    "X-Forge-Actor": session.userId,
    "X-Forge-Time": now,
    "X-Forge-Signature": signature,
  });
  let upstream: Response;
  try {
    const request: RequestInit & { duplex: "half" } = {
      method: "POST",
      headers,
      body,
      duplex: "half",
      redirect: "error",
    };
    upstream = await createSupabaseFetch(25000)(new URL("/functions/v1/forge-csv-preview", endpoint), request);
  } catch {
    if (exceeded) invalid("CSV exceeds 5 MiB limit.");
    throw new Problem(503, "service-unavailable", "CSV validation is temporarily unavailable.");
  }
  if (upstream.status !== 200 && upstream.status !== 422) {
    await upstream.body?.cancel();
    throw new Problem(503, "service-unavailable", "CSV validation is temporarily unavailable.");
  }
  const responseHeaders = new Headers(context.headers);
  responseHeaders.set("Content-Type", upstream.status === 422 ? "application/problem+json" : "application/json");
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

async function applyImport(context: Context) {
  const session = identify(context);
  const input = await json(context);
  if (input.confirm !== true) invalid("Explicit confirmation (confirm: true) is required.");
  const expected = integer(input.expectedValidRowCount, "expectedValidRowCount", 0, 2_147_483_647);
  await throttle(context, "import-apply", session.userId, 10, "global");
  return idempotent(context, input, async () => {
    const record = await context.db.one<{
      result: {
        failure?: string;
        expected?: number;
        createdCount?: number;
        skippedCount?: number;
        duplicateFile?: boolean;
      };
    }>("SELECT forge.apply_import_preview($1,$2,$3) AS result", [session.branchId, context.params.id, expected]);
    const result = record?.result;
    if (!result || result.failure === "not_found") missing("Import preview not found.");
    if (result.failure === "expired") conflict("Import preview expired.");
    if (result.failure === "count_mismatch") invalid(`Expected valid row count mismatch (${result.expected}).`);
    if (!result.duplicateFile)
      await audit(context, "import.members_applied", "import_preview", context.params.id ?? "", {
        createdCount: result.createdCount,
        skippedCount: result.skippedCount,
      });
    return { body: result, status: 200 };
  });
}

export const importRoutes: Route[] = [
  { method: "POST", path: "/imports/members/preview", access: management, handler: previewImport },
  { method: "POST", path: "/imports/{id}/apply", access: owners, handler: applyImport },
];
