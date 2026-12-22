// One Idempotency-Key per write attempt, not per call (audit F-20).
//
// A write that has not been confirmed keeps its key, so a double-click or a retry after a timeout or network error
// sends the same key with the same body and the server replays the first result instead of writing twice (a second
// member, invoice or payment). Once the server answers, the key is dropped: the next identical action is a new write.
// Keys live in this tab's memory for at most 24 hours, the server's idempotency window.

const WINDOW_MS = 24 * 60 * 60 * 1000;
const pending = new Map<string, { key: string; at: number }>();

function fingerprint(scope: string, body: unknown): string {
  return `${scope}\n${JSON.stringify(body ?? null)}`;
}

/** Runs `send` with the key of the unconfirmed attempt for `scope` + `body`, or a new key. */
export async function withWriteAttempt<T>(
  scope: string,
  body: unknown,
  send: (idempotencyKey: string) => Promise<T>,
): Promise<T> {
  const now = Date.now();
  for (const [id, entry] of pending) if (now - entry.at > WINDOW_MS) pending.delete(id);
  const id = fingerprint(scope, body);
  let entry = pending.get(id);
  if (!entry) {
    entry = { key: crypto.randomUUID(), at: now };
    pending.set(id, entry);
  }
  try {
    const result = await send(entry.key);
    pending.delete(id);
    return result;
  } catch (error) {
    // A 4xx answer means the server rejected the write and rolled it back, so a later attempt may use a new key.
    // Network errors, timeouts and 5xx answers (a proxy may time out after the commit) keep the key.
    if (isServerAnswer(error)) pending.delete(id);
    throw error;
  }
}

function isServerAnswer(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}
