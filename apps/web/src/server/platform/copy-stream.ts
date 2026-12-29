import "server-only";
import { Client } from "pg";
import { to as copyTo } from "pg-copy-streams";
import { scopeSql, type DataScope } from "./data-scope";

/** How much of a report may wait in memory for a slow download before reading from the database pauses. */
const BUFFER_BYTES = 8 * 1024 * 1024;

const TIMEOUT_MS = 60_000;

/**
 * Streams a `COPY … TO STDOUT` over its own connection, so a long export does not hold the request's one and is not cut
 * off by its query timeout.
 *
 * Everything runs in one transaction. A transaction pooler (Supabase on port 6543, Hyperdrive) may give each
 * transaction another server connection, so a plain `SET` could miss the COPY and stay behind on a connection that
 * someone else gets next. `SET LOCAL` ends with the transaction. The limit also covers a download that stalls: it
 * cannot keep a pooled connection for longer.
 */
export function copyStream(
  connectionString: string,
  sql: string,
  onClose: () => void = () => undefined,
  scope: DataScope | null = null,
): ReadableStream<Uint8Array> {
  const client = new Client({ connectionString, connectionTimeoutMillis: 10000 });
  // A connection lost during the COPY reaches the caller through the stream; without a listener it would end the process.
  client.on("error", () => undefined);
  let rows: ReturnType<typeof copyTo> | null = null;
  let cancelled = false;
  let closing: Promise<void> | null = null;
  const close = (last?: "COMMIT" | "ROLLBACK") =>
    (closing ??= (async () => {
      try {
        if (last) await client.query(last);
      } catch {
        // The rows were already sent, or the export already failed: ending the connection is all that is left.
      } finally {
        onClose();
        await client.end().catch(() => undefined);
      }
    })());

  return new ReadableStream<Uint8Array>(
    {
      async start(controller) {
        const fail = async (error: unknown, last?: "ROLLBACK") => {
          await close(last);
          controller.error(error);
        };
        try {
          await client.connect();
          await client.query("BEGIN");
          await client.query(`SET LOCAL statement_timeout = ${TIMEOUT_MS}${scope ? `; ${scopeSql(scope)}` : ""}`);
        } catch (error) {
          await fail(error);
          return;
        }
        if (cancelled) return;
        const copy = client.query(copyTo(sql));
        rows = copy;
        copy.on("data", (chunk: Buffer) => {
          controller.enqueue(new Uint8Array(chunk));
          if ((controller.desiredSize ?? 0) <= 0) copy.pause();
        });
        copy.on("error", (error) => void fail(error, "ROLLBACK"));
        copy.once("end", () => {
          void close("COMMIT").then(() => {
            if (!cancelled) controller.close();
          });
        });
      },
      pull() {
        rows?.resume();
      },
      cancel() {
        cancelled = true;
        rows?.destroy();
        return close();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: BUFFER_BYTES }),
  );
}
