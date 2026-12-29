"use client";

import React, { useState } from "react";
import { useSession } from "@/shared/auth/session-context";
import { gymDayIn } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { ConfirmedForm } from "@/shared/ui/confirmed-form";
import { fieldClass } from "@/shared/ui/notice";
import { changeLastDay, lastDayOf, type RoleAssignment } from "../../api/roles";

export function LastDayField({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: string;
  onChange: (day: string) => void;
}) {
  const timeZone = useBranchTimeZone();
  return (
    <div>
      <label htmlFor={`${idPrefix}-last-day`} className="mb-1 block text-xs font-medium">
        Last day (optional)
      </label>
      <input
        id={`${idPrefix}-last-day`}
        type="date"
        min={gymDayIn(timeZone)}
        value={value}
        aria-describedby={`${idPrefix}-last-day-hint`}
        onChange={(e) => onChange(e.target.value)}
        className={fieldClass}
      />
      <p id={`${idPrefix}-last-day-hint`} className="mt-1 text-xs text-[var(--color-text-secondary)]">
        The role ends by itself after this day. Leave it empty for no end.
      </p>
    </div>
  );
}

/** Sets, moves or removes the day after which a role ends by itself. */
export function LastDayForm({
  assignment,
  onClose,
  onSaved,
}: {
  assignment: RoleAssignment;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const timeZone = useBranchTimeZone();
  const now = lastDayOf(assignment, timeZone);
  const [day, setDay] = useState(now);
  return (
    <ConfirmedForm
      idPrefix="last-day"
      title={`${assignment.displayName}'s last day`}
      description={`As ${assignment.roleName} in ${assignment.branchName ?? "the whole organization"}.`}
      submitLabel="Save the last day"
      disabled={day === now}
      onClose={onClose}
      onSubmit={async (stepUp) => {
        await changeLastDay(apiFetch, assignment, day || null, stepUp);
        await onSaved(day ? `Saved ${assignment.displayName}'s last day.` : `${assignment.displayName} stays on.`);
      }}
    >
      <LastDayField idPrefix="edit-role" value={day} onChange={setDay} />
    </ConfirmedForm>
  );
}
