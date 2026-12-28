"use client";

import React from "react";
import { RequiredMark } from "@/shared/ui/required-mark";
import { MEMBER_FIELDS, memberRows, type ColumnMap, type MemberField } from "../lib/member-columns";
import { TableRegion } from "@/shared/ui/table-region";

const PREVIEW_ROWS = 5;

/** Which of the file's columns is which, and the first rows as they will be imported. */
export function ColumnMatching({
  headers,
  rows,
  map,
  onChange,
}: {
  headers: readonly string[];
  rows: readonly (readonly string[])[];
  map: ColumnMap;
  onChange: (field: MemberField, column: number | null) => void;
}) {
  const used = new Set(Object.values(map));
  const left = headers.filter((header, index) => header && !used.has(index));
  const oneName = map.first_name !== null && map.first_name === map.last_name;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
        {MEMBER_FIELDS.map((field) => (
          <div key={field.id}>
            <label htmlFor={`csv-col-${field.id}`} className="mb-1 block text-xs font-medium">
              {field.label}
              {field.required ? <RequiredMark /> : null}
            </label>
            <select
              id={`csv-col-${field.id}`}
              required={field.required}
              value={map[field.id] ?? ""}
              onChange={(e) => onChange(field.id, e.target.value === "" ? null : Number(e.target.value))}
              className="field w-full"
            >
              <option value="">Not in this file</option>
              {headers.map((header, index) => (
                <option key={index} value={index}>
                  {header || `Column ${index + 1}`}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      {oneName ? (
        <p className="text-xs text-[var(--color-text-secondary)]">
          Both names come from one column: the last word becomes the last name.
        </p>
      ) : null}
      {left.length > 0 ? (
        <p className="text-xs text-[var(--color-text-secondary)]">Left out: {left.join(", ")}.</p>
      ) : null}
      <TableRegion label="First rows of the file">
        <table className="data-table">
          <thead>
            <tr>
              {MEMBER_FIELDS.map((field) => (
                <th key={field.id}>{field.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {memberRows(rows.slice(0, PREVIEW_ROWS), map).map((row, index) => (
              <tr key={index}>
                {row.map((value, column) => (
                  <td key={column}>{value || "—"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableRegion>
      {rows.length > PREVIEW_ROWS ? (
        <p className="text-xs text-[var(--color-text-secondary)]">
          First {PREVIEW_ROWS} of {rows.length} rows.
        </p>
      ) : null}
    </div>
  );
}
