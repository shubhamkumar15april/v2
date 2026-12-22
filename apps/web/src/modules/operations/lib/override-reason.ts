/** The server's limit for a manual-override reason (`server/features/classes.ts` `checkIn`, `string(reason, "reason", 300)`). */
export const OVERRIDE_REASON_MAX = 300;

/** The server's rule and message, checked before sending: trimmed, not empty, at most 300 characters. */
export function overrideReasonProblem(reason: string): string | null {
  const trimmed = reason.trim();
  if (!trimmed || trimmed.length > OVERRIDE_REASON_MAX || reason.includes("\0")) {
    return `Reason is required and must be at most ${OVERRIDE_REASON_MAX} characters.`;
  }
  return null;
}
