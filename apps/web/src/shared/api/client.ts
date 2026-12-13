import createClient, { type Middleware } from "openapi-fetch";
import type { components, paths } from "@/generated/api-schema";

export type ProblemDetails = components["schemas"]["ProblemDetails"];
export type SessionResponse = components["schemas"]["SessionResponseDto"];
export type HealthStatus = components["schemas"]["HealthStatusDto"];

export class ApiProblemError extends Error {
  readonly status: number;
  readonly problem: ProblemDetails;

  constructor(status: number, problem: ProblemDetails) {
    super(problem.detail ?? problem.title ?? `API request failed (${status})`);
    this.name = "ApiProblemError";
    this.status = status;
    this.problem = problem;
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function createForgeApiClient(
  getCsrfToken: () => string | null,
  baseUrl?: string,
) {
  const resolvedBaseUrl =
    baseUrl ?? (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");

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
