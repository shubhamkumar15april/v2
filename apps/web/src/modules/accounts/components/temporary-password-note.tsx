import { formatDateTime } from "@/shared/lib/format";

/** Under an account's status while the person has not chosen their own password yet. */
export function TemporaryPasswordNote({
  deadline,
  timeZone,
}: {
  deadline: string | null;
  timeZone: string | undefined;
}) {
  if (!deadline) return null;
  return new Date(deadline) <= new Date() ? (
    <p className="mt-1 text-xs text-[var(--color-danger-text)]">Temporary password expired. Reset it to let them in.</p>
  ) : (
    <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
      Temporary password works until {formatDateTime(deadline, timeZone)}
    </p>
  );
}
