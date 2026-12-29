"use client";

import React from "react";
import { fieldClass } from "@/shared/ui/notice";
import type { AssignableRole, Organization, PlaceOfRole } from "../../api/roles";

/** The first role and place on offer. */
export function firstPlace(assignable: readonly AssignableRole[]): PlaceOfRole {
  // The least powerful role comes last in the list, and is what a form starts with.
  const last = assignable[assignable.length - 1];
  return { role: last?.role ?? "reception", branchId: placesOf(last)[0] ?? null };
}

const placesOf = (role: AssignableRole | undefined): (string | null)[] =>
  role ? [...(role.everywhere ? [null] : []), ...role.branchIds] : [];

/** Which role, and where: only what the signed-in person may give. */
export function RoleFields({
  idPrefix,
  organization,
  assignable,
  value,
  onChange,
}: {
  idPrefix: string;
  organization: Organization;
  assignable: readonly AssignableRole[];
  value: PlaceOfRole;
  onChange: (next: PlaceOfRole) => void;
}) {
  const chosen = assignable.find((role) => role.role === value.role);
  const names = new Map(organization.branches.map((branch) => [branch.id, branch.name]));
  return (
    <div className="grid gap-3 @sm:grid-cols-2">
      <div>
        <label htmlFor={`${idPrefix}-role`} className="mb-1 block text-xs font-medium">
          Role
        </label>
        <select
          id={`${idPrefix}-role`}
          value={value.role}
          className={fieldClass}
          onChange={(e) => {
            const next = assignable.find((role) => role.role === e.target.value);
            if (!next) return;
            const places = placesOf(next);
            onChange({
              role: next.role,
              branchId: places.includes(value.branchId) ? value.branchId : (places[0] ?? null),
            });
          }}
        >
          {assignable.map((role) => (
            <option key={role.role} value={role.role}>
              {role.roleName}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${idPrefix}-branch`} className="mb-1 block text-xs font-medium">
          Works in
        </label>
        <select
          id={`${idPrefix}-branch`}
          value={value.branchId ?? ""}
          className={fieldClass}
          onChange={(e) => onChange({ ...value, branchId: e.target.value || null })}
        >
          {placesOf(chosen).map((branchId) => (
            <option key={branchId ?? ""} value={branchId ?? ""}>
              {branchId ? (names.get(branchId) ?? "Branch") : "Whole organization"}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
