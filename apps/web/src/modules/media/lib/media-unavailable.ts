import { ApiProblemError } from "@/shared/auth/session-context";

/** The legacy BFF has no Media routes: a 404 on the collection means the .NET Media module is not enabled yet. */
export const isMediaUnavailable = (error: unknown) => error instanceof ApiProblemError && error.status === 404;

export const MEDIA_UNAVAILABLE_TEXT = "The video library is not available on this server yet.";

export const problemText = (error: unknown, fallback: string) =>
  error instanceof ApiProblemError || error instanceof Error ? error.message : fallback;
