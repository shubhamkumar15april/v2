/** AC-098 / FR-ASM-03: the non-medical notice shown on every workout and assessment page, server and demo mode alike. */
export const HEALTH_NOTICE =
  "Workouts and body measurements are non-medical, non-nutrition fitness tracking notes and do not constitute professional medical advice.";

/** `text` is the branch's own wording when the API returns one; otherwise the default notice. */
export function HealthNotice({ text = HEALTH_NOTICE }: { text?: string }) {
  return (
    <div
      role="note"
      className="rounded-lg border border-[var(--color-info)]/35 bg-[var(--color-info-bg)] p-3 text-xs font-medium text-[var(--color-info-text)]"
    >
      {text}
    </div>
  );
}
