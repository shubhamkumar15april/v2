"use client";

import React from "react";
import { cn } from "../lib/utils";

/** Only the digits of what was typed, without leading zeros: "030" is "30", "abc" is "", "0" stays "0". */
export function wholeNumberText(typed: string): string {
  return typed.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
}

type InputProps = Omit<React.ComponentProps<"input">, "type" | "inputMode" | "value" | "defaultValue" | "onChange">;

/**
 * A whole number that is typed, such as a number of days: digits only, no steppers, and no zero left in front. The
 * value is the text as typed, so the field can be empty; the form checks the range when it is sent.
 */
export function WholeNumberInput({
  value,
  onValueChange,
  unit,
  maxLength = 6,
  className,
  ...input
}: InputProps & {
  value: string;
  onValueChange: (value: string) => void;
  /** Shown inside the field after the number, for example "days". */
  unit?: string;
}) {
  const field = (
    <input
      {...input}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      maxLength={maxLength}
      value={value}
      onChange={(event) => onValueChange(wholeNumberText(event.target.value))}
      className={cn("tabular-nums", className, unit && "pr-14")}
    />
  );
  if (!unit) return field;
  return (
    <span className="relative block">
      {field}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-[var(--color-text-secondary)]"
      >
        {unit}
      </span>
    </span>
  );
}
