// RFC 9457 problem responses in exactly the API's shape and headers (dispatch.ts / ForgeExceptionHandler), for
// requests the edge answers itself. Problem `type` codes are part of the API contract.

const titles: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  413: "Payload Too Large",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

export function problem(
  status: number,
  code: string,
  detail: string,
  instance: string,
  extra: Record<string, string> = {},
): Response {
  const traceId = crypto.randomUUID();
  const body =
    code === "not-found"
      ? { type: `https://forge.invalid/problems/${code}`, status, title: titles[status], detail, instance, traceId }
      : { type: `https://forge.invalid/problems/${code}`, title: titles[status], status, detail, instance, traceId };
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/problem+json; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      "X-Correlation-ID": traceId,
      ...extra,
    },
  });
}
