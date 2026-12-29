"use client";

import React from "react";
import { formatDate, formatDateTime } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { TableRegion } from "@/shared/ui/table-region";
import { lastDayOf, reviewDue, type RoleAssignment } from "../../api/roles";
import { changeSummary, permissionChoices } from "../../lib/role-permissions";

/** One row for each role a person has: somebody with two roles is listed twice. */
export function AssignmentTable({
  items,
  editing,
  onPermissions,
  onLastDay,
  onConfirm,
  onEnd,
}: {
  items: readonly RoleAssignment[];
  editing: boolean;
  onPermissions: (assignment: RoleAssignment) => void;
  onLastDay: (assignment: RoleAssignment) => void;
  /** The person should keep the role. */
  onConfirm: (assignment: RoleAssignment) => void;
  onEnd: (assignment: RoleAssignment) => void;
}) {
  const timeZone = useBranchTimeZone();
  return (
    <TableRegion label="Roles and assignments table">
      <table className="data-table">
        <thead>
          <tr>
            <th>Person</th>
            <th>Role</th>
            <th>Works in</th>
            <th>Since</th>
            <th>Last sign-in</th>
            {editing ? <th className="text-right">Actions</th> : null}
          </tr>
        </thead>
        <tbody>
          {items.map((row) => {
            const changed = changeSummary(row.role, row.permissions);
            return (
              <tr key={row.id} className="stack-row">
                <td className="cell-lead">
                  <p className="font-medium">
                    {row.displayName}
                    {row.own ? <span className="font-normal text-[var(--color-text-secondary)]"> (you)</span> : null}
                  </p>
                  <p className="text-xs text-[var(--color-text-secondary)]">{row.email}</p>
                </td>
                <td className="cell-state">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span>{row.roleName}</span>
                    {row.status !== "active" ? <StatusBadge tone="neutral" label={row.status} /> : null}
                    {!row.own && reviewDue(row) ? <StatusBadge tone="warning" label="Review due" /> : null}
                  </div>
                  {row.expiresAt ? (
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      Last day {formatDate(lastDayOf(row, timeZone))}
                    </p>
                  ) : null}
                  {changed ? <p className="text-xs text-[var(--color-text-secondary)]">{changed}</p> : null}
                </td>
                <td className="cell-detail">{row.branchName ?? "Whole organization"}</td>
                <td className="cell-note" data-label="Since">
                  <span>{formatDateTime(row.createdAt, timeZone)}</span>
                  {row.createdByName ? (
                    <p className="text-xs text-[var(--color-text-secondary)]">by {row.createdByName}</p>
                  ) : null}
                </td>
                <td className="cell-note" data-label="Last sign-in">
                  <span>{row.lastLoginAt ? formatDateTime(row.lastLoginAt, timeZone) : "Never"}</span>
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    Two-step sign-in {row.twoStep ? "on" : "off"}
                  </p>
                </td>
                {editing ? (
                  <td className="cell-action">
                    <div className="flex flex-wrap justify-end gap-2">
                      {row.canChangePermissions && permissionChoices(row.role).length > 0 ? (
                        <Button type="button" size="sm" variant="secondary" onClick={() => onPermissions(row)}>
                          Permissions
                        </Button>
                      ) : null}
                      {row.canChangePermissions && row.role !== "org_head" ? (
                        <Button type="button" size="sm" variant="secondary" onClick={() => onLastDay(row)}>
                          Last day
                        </Button>
                      ) : null}
                      {row.canChangePermissions && reviewDue(row) ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          aria-label={`Keep ${row.displayName}'s ${row.roleName} role`}
                          onClick={() => onConfirm(row)}
                        >
                          Keep
                        </Button>
                      ) : null}
                      {row.canEnd ? (
                        <Button type="button" size="sm" variant="secondary" onClick={() => onEnd(row)}>
                          End role
                        </Button>
                      ) : null}
                    </div>
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableRegion>
  );
}
