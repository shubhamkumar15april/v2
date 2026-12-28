import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { compressDownload } from "../../../worker/compress-download";
import { createEdgeWorker } from "../../../worker/edge-proxy";

const csv = `\uFEFFdate,member,amount\r\n${'"2026-12-26","Asha Patel","1500.00"\r\n'.repeat(5000)}`;
const url = "https://forge.example/api/v1/reports/cash_summary?format=csv";
const ask = (accept: string | null, init: RequestInit = {}) =>
  new Request(url, { ...init, headers: accept === null ? {} : { "Accept-Encoding": accept } });
const answer = (type = "text/csv; charset=utf-8", headers: Record<string, string> = {}) =>
  new Response(csv, { headers: { "Content-Type": type, "Cache-Control": "private, no-store", ...headers } });
const bytes = async (response: Response) => Buffer.from(await response.arrayBuffer());

describe("compressDownload", () => {
  it("sends a CSV as gzip that unpacks to the same bytes, and keeps the other headers", async () => {
    const response = compressDownload(ask("gzip, deflate, br"), answer("text/csv; charset=utf-8", { Vary: "Cookie" }));
    expect(response.headers.get("content-encoding")).toBe("gzip");
    expect(response.headers.get("vary")).toBe("Cookie, Accept-Encoding");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const packed = await bytes(response);
    expect(packed.length).toBeLessThan(csv.length / 10);
    expect(gunzipSync(packed).equals(Buffer.from(csv))).toBe(true);
  });

  it("goes by what the visitor sent, which Cloudflare keeps beside its own header", () => {
    const plain = Object.assign(ask("gzip, br"), { cf: { clientAcceptEncoding: "identity" } });
    expect(compressDownload(plain, answer()).headers.get("content-encoding")).toBeNull();
    const gzip = Object.assign(ask(null), { cf: { clientAcceptEncoding: "br, gzip" } });
    expect(compressDownload(gzip, answer()).headers.get("content-encoding")).toBe("gzip");
  });

  it.each([null, "br", "gzip;q=0", "identity"])(
    "leaves the file as it is for a browser that sends %s",
    async (accept) => {
      const response = compressDownload(ask(accept), answer());
      expect(response.headers.get("content-encoding")).toBeNull();
      expect((await bytes(response)).equals(Buffer.from(csv))).toBe(true);
    },
  );

  it("touches nothing but CSV that is not compressed yet", () => {
    for (const other of [
      answer("application/json"),
      answer("text/html"),
      answer("text/csv", { "Content-Encoding": "br" }),
      new Response("no", { status: 403, headers: { "Content-Type": "text/csv" } }),
    ]) {
      expect(compressDownload(ask("gzip"), other)).toBe(other);
    }
  });

  it("covers both backends", async () => {
    const next = { fetch: async () => answer() };
    const signedIn = new Request(url, {
      headers: { "Accept-Encoding": "gzip", Cookie: `forge_session=${"a".repeat(43)}` },
    });
    const bff = await createEdgeWorker(next).fetch(signedIn, {}, {});
    expect(bff.headers.get("content-encoding")).toBe("gzip");
    const api = await createEdgeWorker(next, (async () => answer()) as typeof fetch).fetch(
      signedIn,
      { FORGE_API_ORIGIN: "https://api.forge.example", FORGE_EDGE_SECRET: "s".repeat(40) },
      {},
    );
    expect(api.headers.get("content-encoding")).toBe("gzip");
  });
});
