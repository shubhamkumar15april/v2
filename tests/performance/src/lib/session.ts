import http from "k6/http";
import { sleep } from "k6";
import { BASE_HEADERS, BASE_URL, ORIGIN, SESSIONS_PER_USER, USERS } from "../config.ts";

/** A signed-in session handed from setup() to the virtual users. */
export interface PerfSession {
  cookies: Record<string, string>;
  csrf: string;
  role: string;
}

const json = (body: unknown) => (typeof body === "string" ? (JSON.parse(body) as Record<string, unknown>) : {});

/**
 * Signs in each configured account SESSIONS_PER_USER times, the way the browser does: GET /session for the CSRF
 * token, then POST /auth/login with it. Waits out sign-in throttling (429 + Retry-After) instead of failing.
 */
export function openSessions(): PerfSession[] {
  const sessions: PerfSession[] = [];
  for (const user of USERS) {
    for (let n = 0; n < SESSIONS_PER_USER; n++) {
      const jar = new http.CookieJar();
      const probe = http.get(`${BASE_URL}/api/v1/session`, { jar, headers: BASE_HEADERS, tags: { endpoint: "setup" } });
      const login = http.post(`${BASE_URL}/api/v1/auth/login`, JSON.stringify(user), {
        jar,
        headers: {
          ...BASE_HEADERS,
          "Content-Type": "application/json",
          Origin: ORIGIN,
          "X-CSRF-TOKEN": String(json(probe.body).csrfToken),
        },
        tags: { endpoint: "setup" },
      });
      if (login.status === 429) {
        sleep(Number(login.headers["Retry-After"] ?? "60") + 1);
        n--;
        continue;
      }
      if (login.status !== 200)
        throw new Error(`sign-in failed for ${user.email}: ${login.status} ${String(login.body)}`);
      const session = json(
        http.get(`${BASE_URL}/api/v1/session`, { jar, headers: BASE_HEADERS, tags: { endpoint: "setup" } }).body,
      );
      const cookies: Record<string, string> = {};
      for (const [name, values] of Object.entries(jar.cookiesForURL(BASE_URL))) cookies[name] = values[0];
      sessions.push({
        cookies,
        csrf: String(session.csrfToken),
        role: String((session.user as { role?: string })?.role ?? ""),
      });
    }
  }
  return sessions;
}

/**
 * Puts the VU's share of the sessions into its cookie jar. Called every iteration: k6 empties each VU's jar
 * between iterations, so a one-time install signs the VU out from its second iteration on.
 */
export function useSession(sessions: PerfSession[]): PerfSession | null {
  if (!sessions.length) return null;
  const session = sessions[(__VU - 1) % sessions.length];
  const jar = http.cookieJar();
  for (const [name, value] of Object.entries(session.cookies)) jar.set(BASE_URL, name, value);
  return session;
}
