import { HOME_PARTS } from "./branch-overview";
import { REQUEST_TIMEOUT_MS, retryDelay, timeLimit } from "./client";

/** Reads that the app start (GET /session, including them) already answered; the screens that need them find them cached. */
export const START_READS = [
  ["branches", "/api/v1/branches"],
  ["preferences", "/api/v1/me/preferences"],
  ["overview", "/api/v1/overview"],
  ["alerts", "/api/v1/alerts"],
] as const;

/** Where the gym desk is next: the page itself, the address that leads to it, and sign-in. */
export const HOME_PATHS: readonly string[] = ["/", "/overview", "/login"];

/** What the app start asks for with the session; more when the gym desk opens. */
export const startIncludes = (opensHome: boolean) => [
  ...START_READS.map(([key]) => key),
  ...(opensHome ? HOME_PARTS : []),
];

const startPath = (opensHome: boolean) => `/api/v1/session?include=${startIncludes(opensHome).join(",")}`;

export const LOGGED_OUT_SESSION_KEY = "forge.auth.logged-out";

interface EarlySession {
  path: string;
  at: number;
  answer: Promise<Response>;
}

declare global {
  interface Window {
    __forgeEarlySession?: EarlySession;
  }
}

/** Older than this, the app asks again: the answer may no longer be who is signed in. */
const EARLY_SESSION_MAX_AGE_MS = 15_000;

/**
 * Runs in the page's head, before the app's own code has downloaded, so that download and the first read happen at the
 * same time instead of one after the other. It sends the very request the app start would send, and the app takes over
 * the answer (`takeEarlySession`). Any failure here is ignored: the app then asks by itself.
 */
export const EARLY_SESSION_SCRIPT = `(function(){try{
if(navigator.onLine===false||sessionStorage.getItem(${JSON.stringify(LOGGED_OUT_SESSION_KEY)})==="1")return;
var p=${JSON.stringify(HOME_PATHS)}.indexOf(location.pathname)<0?${JSON.stringify(startPath(false))}:${JSON.stringify(startPath(true))};
var a=fetch(p,{credentials:"include",cache:"no-store",headers:{Accept:"application/json"},signal:AbortSignal.timeout?AbortSignal.timeout(${REQUEST_TIMEOUT_MS}):undefined});
a.catch(function(){});window.__forgeEarlySession={path:p,at:Date.now(),answer:a};
}catch(e){}})();`;

/** `fetch` for the app start: takes the answer the page's head already asked for, once, if it is for the same request. */
export async function fetchSession(request: Request): Promise<Response> {
  const early = window.__forgeEarlySession;
  delete window.__forgeEarlySession;
  const { pathname, search } = new URL(request.url);
  let first: Response | undefined;
  if (
    early &&
    early.path === decodeURIComponent(pathname + search) &&
    Date.now() - early.at < EARLY_SESSION_MAX_AGE_MS
  ) {
    try {
      first = await early.answer;
      if (first.ok) return first;
    } catch (cause) {
      // It has had its full time; asking again would double the wait.
      if ((cause as { name?: unknown } | null)?.name === "TimeoutError") throw cause;
    }
  }
  const ask = () => fetch(request.clone(), { signal: timeLimit() });
  const answer = first ?? (await ask());
  const delay = retryDelay(answer);
  if (delay === null) return first ? ask() : answer;
  await new Promise((resolve) => setTimeout(resolve, delay));
  return ask();
}
