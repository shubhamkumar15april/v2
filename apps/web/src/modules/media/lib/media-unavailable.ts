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

/**
 * Two lists on one page ask at the same moment. The first answer settles whether this server has videos, so the second
 * waits for it and is not sent when the answer is no.
 */
export function afterFirstAnswer<T>(ask: () => Promise<T>): Promise<T> {
  if (firstAnswer) return firstAnswer.then(ask);
  const asked = ask();
  firstAnswer = asked.then(
    () => undefined,
    (error: unknown) => {
      if (isMediaUnavailable(error)) throw error;
    },
  );
  // Whoever asked handles the refusal; this copy only holds back the ones that wait.
  firstAnswer.catch(() => undefined);
  return asked;
}
let firstAnswer: Promise<void> | null = null;

export const MEDIA_UNAVAILABLE_TEXT = "The video library is not available on this server yet.";

export const problemText = (error: unknown, fallback: string) =>
  error instanceof ApiProblemError || error instanceof Error ? error.message : fallback;
