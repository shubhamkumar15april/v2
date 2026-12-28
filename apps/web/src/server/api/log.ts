import "server-only";

/**
 * Server log lines for failures and refusals: one line of JSON each, so any log viewer shows every field (an object
 * passed to console was printed as `{}` in development). Only codes, the route template and the request id are
 * written: never ids from the path, query strings, bodies, addresses, names or free-text messages.
 */
export interface FailureContext {
  traceId: string;
  method: string;
  /** The route template, for example /members/{id}. */
  route: string;
  /** The problem returned to the client. */
  code: string;
  status: number;
}

export function sqlState(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : undefined;
}

/** Whether pg stopped waiting for a statement at FORGE_DB_QUERY_TIMEOUT_MS (its own error, without an SQLSTATE). */
export const isQueryTimeout = (error: unknown): boolean =>
  error instanceof Error && error.message === "Query read timeout";

/** Class name, SQLSTATE or system error code, and (for a missing table or column only) which one is missing. */
export function describeError(error: unknown): Record<string, string> {
  const fields: Record<string, string> = {};
  const name = error instanceof Error ? error.constructor.name || error.name : typeof error;
  if (/^[A-Za-z_$][\w$]{0,60}$/.test(name)) fields.error = name;
  const state = sqlState(error);
  const code = (error as { code?: unknown } | null)?.code;
  if (state) fields.sqlState = state;
  else if (typeof code === "string" && /^[A-Z][A-Z0-9_]{2,40}$/.test(code)) fields.errorCode = code;
  // 42P01 undefined table, 42703 undefined column: the database is behind the migrations. The message holds only the
  // schema name, never data.
  if ((state === "42P01" || state === "42703") && error instanceof Error) {
    const missing = /^(?:relation|column) "?([\w.]{1,120})"?(?: of relation "([\w.]{1,120})")? does not exist$/.exec(
      error.message,
    );
    if (missing?.[1]) fields.missing = missing[2] ? `${missing[2]}.${missing[1]}` : missing[1];
  }
  return fields;
}

export function logFailure(event: string, context: FailureContext, error?: unknown): void {
  console.error(JSON.stringify({ event, ...context, ...(error === undefined ? {} : describeError(error)) }));
}

/** Same trail as .NET's Forge.Security log (event 7101). */
export function logSecurityEvent(context: FailureContext): void {
  console.warn(JSON.stringify({ event: "Forge security event", ...context }));
}
