/** What the app start asks GET /session to include, as a test wants it answered; the others come back null, as if refused. */
export interface StartFeeds {
  branches?: unknown;
  preferences?: unknown;
  overview?: unknown;
  alerts?: unknown;
}

/**
 * The body a mocked server gives for GET /session (`path` with its query): the session itself, with the app's opening
 * reads when it is asked to include them. Undefined for any other path.
 */
export function sessionAnswer(path: string, session: () => object, feeds: StartFeeds = {}): object | undefined {
  const [name, query] = path.replace(/^\/api\/v1/, "").split("?");
  if (name !== "/session") return undefined;
  if (!query?.includes("include=")) return session();
  const none = { branches: null, preferences: null, overview: null, alerts: null, unavailable: [] };
  return { ...session(), included: { ...none, ...feeds } };
}
