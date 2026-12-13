import type { Context } from "./context";

export function csvDownload(context: Context, filename: string, rows: Iterable<readonly unknown[]>): Response {
  const lines = rows[Symbol.iterator]();
  const encoder = new TextEncoder();
  const encode = (value: unknown) => {
    const text = value instanceof Date ? value.toISOString() : String(value ?? "");
    const strippedBom = text.replace(/^\ufeff+/, "");
    const escaped =
      typeof value === "string" && (/^[\s]*[=+@-]/.test(strippedBom) || /^[\t\r]/.test(strippedBom))
        ? `'${text}`
        : text;
    return `"${escaped.replaceAll('"', '""')}"`;
  };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      let chunk = "";
      for (let i = 0; i < 128; i++) {
        const row = lines.next();
        if (row.done) {
          if (chunk) controller.enqueue(encoder.encode(chunk));
          controller.close();
          return;
        }
        chunk += row.value.map(encode).join(",") + "\r\n";
      }
      controller.enqueue(encoder.encode(chunk));
    },
  });
  const headers = new Headers(context.headers);
  headers.set("Content-Type", "text/csv; charset=utf-8");
  headers.set("Content-Disposition", `attachment; filename="${filename.replace(/[^a-zA-Z0-9_.-]/g, "_")}"`);
  return new Response(stream, { headers });
}
