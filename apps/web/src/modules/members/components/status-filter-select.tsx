import React from "react";
import { FilterSelect } from "@/shared/ui/filter-bar";
import { CURRENT_STATUSES, INACTIVE_STATUSES } from "../lib/status-filter";

/** The directory's status dropdown. Inactive members are its second group. */
export function StatusFilterSelect({
  value,
  isDesk,
  onChange,
}: {
  value: string;
  isDesk: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <FilterSelect label="Status" name="Filter by status" value={value} neutral="all" onChange={onChange}>
      {CURRENT_STATUSES.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
      <optgroup label="Inactive members">
        {INACTIVE_STATUSES.filter((option) => isDesk || !option.deskOnly).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </optgroup>
    </FilterSelect>
  );
}
