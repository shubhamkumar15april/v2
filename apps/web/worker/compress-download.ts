// Compresses CSV downloads on their way out of the Worker. Cloudflare compresses pages, programs and JSON by itself,
// but not `text/csv` (developers.cloudflare.com/speed/optimization/content/compression), so an export left at its full
// size: a report of 19 MB is about 2 MB with gzip. The browser unpacks it, so the saved file is the same, byte for
// byte. It works on the stream as it passes: no copy is kept, and the database and the API have nothing more to do.
//
// Only CSV. An answer that carries a secret next to text the caller chose must not be compressed by hand (BREACH);
// exports carry no tokens.

/** What the visitor's browser accepts. Cloudflare replaces the header, and keeps the visitor's own in `cf`. */
function acceptsGzip(request: Request): boolean {
  const cf = (request as Request & { cf?: { clientAcceptEncoding?: string } }).cf;
  const accepted = cf?.clientAcceptEncoding ?? request.headers.get("accept-encoding") ?? "";
  return accepted.split(",").some((entry) => {
    const [name, ...parameters] = entry
      .trim()
      .toLowerCase()
      .split(/\s*;\s*/);
    return name === "gzip" && !parameters.some((parameter) => /^q=0(?:\.0*)?$/.test(parameter));
  });
}

export function compressDownload(request: Request, response: Response): Response {
  const encoding = response.headers.get("content-encoding");
  if (
    request.method !== "GET" ||
    response.status !== 200 ||
    !response.body ||
    (encoding !== null && encoding !== "identity") ||
    !/^text\/csv(?:;|$)/i.test(response.headers.get("content-type") ?? "")
  ) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.append("Vary", "Accept-Encoding");
  if (!acceptsGzip(request)) return new Response(response.body, { status: 200, headers });
  headers.set("Content-Encoding", "gzip");
  headers.delete("Content-Length");
  const body = response.body.pipeThrough(new CompressionStream("gzip") as ReadableWritablePair<Uint8Array, Uint8Array>);
  // `manual`: the body is already gzip; without it the Workers runtime would compress it a second time.
  return new Response(body, { status: 200, headers, encodeBody: "manual" } as ResponseInit);
}
