import React from "react";
import { cn } from "../lib/utils";

function initialsOf(name: string): string {
  // "Asha Rao (M-000012)" is still AR.
  const parts = name
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "M";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toUpperCase();
}

const HUES = 6;

/** The same person always gets the same colour. */
function hueOf(name: string): number {
  let sum = 0;
  for (const char of name.trim().toLowerCase()) sum = (sum * 31 + char.charCodeAt(0)) >>> 0;
  return sum % HUES;
}

/** A person's initials on a soft tint, beside their name in a list. The name says who it is, so this stays silent. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-hue={hueOf(name)}
      className={cn(
        "avatar flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold select-none",
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
