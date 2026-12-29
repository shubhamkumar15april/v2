import createClient, { type Middleware } from "openapi-fetch";
import type { components, paths } from "@/generated/api-schema";

export type ProblemDetails = components["schemas"]["ProblemDetails"];
export type SessionResponse = components["schemas"]["SessionResponseDto"];
export type HealthStatus = components["schemas"]["HealthStatusDto"];

/** On an unexpected server error, the start of the request id that the server log line carries. */
function supportReference(status: number, problem: ProblemDetails): string {
  const traceId = problem.traceId;
  if (status < 500 || !traceId || problem.type?.endsWith("/service-paused")) return "";
  return ` (reference ${traceId.slice(0, 8)})`;
}

export class ApiProblemError extends Error {
  readonly status: number;
  readonly problem: ProblemDetails;

  constructor(status: number, problem: ProblemDetails) {
    super(`${problem.detail ?? problem.title ?? `API request failed (${status})`}${supportReference(status, problem)}`);
    this.name = "ApiProblemError";
    this.status = status;
    this.problem = problem;
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** No request waits longer than this for its answer, so a server that never replies ends in an error, not in a spinner. */
export const REQUEST_TIMEOUT_MS = 30_000;
export const timeLimit = (ms = REQUEST_TIMEOUT_MS): AbortSignal | undefined =>
  typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(ms) : undefined;

const LONGEST_WAIT_SECONDS = 5;

/**
 * How long a read should wait before asking once more, or null to report the refusal. Only when the server is busy or a
 * limit is used up and it says it will be free in a few seconds. The random part keeps many tabs from returning together.
 */
export function retryDelay(response: Response): number | null {
  if (response.status !== 429 && response.status !== 503) return null;
  const seconds = Number(response.headers.get("Retry-After") ?? NaN);
  return seconds >= 0 && seconds <= LONGEST_WAIT_SECONDS ? seconds * 1000 + Math.random() * 1000 : null;
}

export function createForgeApiClient(getCsrfToken: () => string | null, baseUrl?: string) {
  const resolvedBaseUrl = baseUrl ?? (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");

  const csrfMiddleware: Middleware = {
    async onRequest({ request }) {
      const method = request.method.toUpperCase();
      if (!SAFE_METHODS.has(method)) {
        const csrfToken = getCsrfToken();
        if (csrfToken) {
          request.headers.set("X-CSRF-TOKEN", csrfToken);
        }
      }
      return request;
    },
  };

  const client = createClient<paths>({
    baseUrl: resolvedBaseUrl,
    credentials: "include",
    cache: "no-store",
    querySerializer: { array: { style: "form", explode: false } },
    headers: {
      Accept: "application/json",
    },
  });

  client.use(csrfMiddleware);
  return client;
}

export async function parseProblemResponse(response: Response): Promise<ApiProblemError> {
  try {
    const data = (await response.json()) as ProblemDetails;
    return new ApiProblemError(response.status, data);
  } catch {
    return new ApiProblemError(response.status, {
      title: response.statusText || "Request failed",
      status: response.status,
      detail: "Unexpected error response from server.",
    });
  }
}
