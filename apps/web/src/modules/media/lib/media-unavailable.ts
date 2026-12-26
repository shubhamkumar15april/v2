import { ApiProblemError } from "@/shared/auth/session-context";

/** The legacy BFF has no Media routes: a 404 on the collection means the .NET Media module is not enabled yet. */
export function isMediaUnavailable(error: unknown): boolean {
  const unavailable = error instanceof ApiProblemError && error.status === 404;
  if (unavailable) knownUnavailable = true;
  return unavailable;
}

/** The server said so earlier in this tab: do not ask it again on every visit. */
export const isMediaKnownUnavailable = () => knownUnavailable;
let knownUnavailable = false;

export const MEDIA_UNAVAILABLE_TEXT = "The video library is not available on this server yet.";

export const problemText = (error: unknown, fallback: string) =>
  error instanceof ApiProblemError || error instanceof Error ? error.message : fallback;
