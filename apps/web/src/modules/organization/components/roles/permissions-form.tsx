"use client";

import React, { useState } from "react";
import type { Permission } from "@/generated/permissions";
import { useCan } from "@/shared/auth/access";
import { useSession } from "@/shared/auth/session-context";
import { changePermissions, type RoleAssignment } from "../../api/roles";
import { permissionChanges, permissionChoices } from "../../lib/role-permissions";
import { ConfirmedForm } from "@/shared/ui/confirmed-form";

/** Switches single permissions of one person's role on or off. */
export function PermissionsForm({
  assignment,
  onClose,
  onSaved,
}: {
  assignment: RoleAssignment;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const can = useCan();
  const groups = permissionChoices(assignment.role);
  const [wanted, setWanted] = useState<ReadonlySet<Permission>>(
    () =>
      new Set(
        groups
          .flatMap((group) => group.choices)
          .filter(({ key, starts }) => assignment.permissions[key] ?? starts)
          .map(({ key }) => key),
      ),
  );
  const changes = permissionChanges(assignment.role, assignment.permissions, wanted);
  const toggle = (key: Permission) => {
    const next = new Set(wanted);
    if (!next.delete(key)) next.add(key);
    setWanted(next);
  };
  return (
    <ConfirmedForm
      idPrefix="role-permissions"
      title={`What ${assignment.displayName} may do`}
      description={`${assignment.roleName}, ${assignment.branchName ?? "whole organization"}. What the role always includes is not listed.`}
      submitLabel="Save permissions"
      disabled={Object.keys(changes).length === 0}
      onClose={onClose}
      onSubmit={async (stepUp) => {
        await changePermissions(apiFetch, assignment, changes, stepUp);
        await onSaved(`Saved what ${assignment.displayName} may do as ${assignment.roleName}.`);
      }}
    >
      {groups.length === 0 ? (
        <p className="text-sm text-[var(--color-text-secondary)]">Everything this role does is fixed.</p>
      ) : null}
      {groups.map(({ area, choices }) => (
        <fieldset key={area}>
          <legend className="mb-1 text-xs font-semibold text-[var(--color-text-secondary)]">{area}</legend>
          {choices.map(({ key, name, starts }) => {
            const on = wanted.has(key);
            // Nobody gives a permission they do not have themselves; taking one away is always possible.
            const locked = !on && !can(key);
            return (
              <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm sm:min-h-9">
                <input type="checkbox" checked={on} disabled={locked} onChange={() => toggle(key)} />
                <span className="min-w-0 flex-1">{name}</span>
                {on !== starts ? (
                  <span className="shrink-0 text-xs text-[var(--color-text-secondary)]">
                    {starts ? "Usually on" : "Usually off"}
                  </span>
                ) : null}
              </label>
            );
          })}
        </fieldset>
      ))}
    </ConfirmedForm>
  );
}
