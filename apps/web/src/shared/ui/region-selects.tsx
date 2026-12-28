"use client";

import React, { useMemo } from "react";

type SelectProps = Omit<React.ComponentProps<"select">, "value" | "onChange" | "children"> & {
  value: string;
  onValueChange: (value: string) => void;
};

/** Browsers still list some zones by an old name. */
const ZONE_NAMES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Europe/Kiev": "Europe/Kyiv",
};

/** Currencies no country uses any more are listed by browsers too; their names carry the years they were used. */
const isPast = (name: string) => /\d{4}/.test(name);

/** `kept`, which may be a value this browser does not list, is always one of the choices. */
const withKept = (values: string[], kept: string) => [...new Set(kept ? [...values, kept] : values)].sort();

/** The time there now, such as "4:05 pm": how someone knows they chose the right zone. */
function timeIn(timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone }).format(new Date());
  } catch {
    return null;
  }
}

/** A branch's time zone, chosen from a list: a typed name is easy to get wrong. */
export function TimeZoneSelect({ value, onValueChange, id, ...select }: SelectProps) {
  const zones = useMemo(
    () =>
      withKept(
        Intl.supportedValuesOf("timeZone").map((zone) => ZONE_NAMES[zone] ?? zone),
        value,
      ),
    [value],
  );
  const now = value ? timeIn(value) : null;
  return (
    <>
      <select
        {...select}
        id={id}
        value={value}
        aria-describedby={now ? `${id}-now` : undefined}
        onChange={(event) => onValueChange(event.target.value)}
      >
        {value ? null : <option value="">Choose a time zone</option>}
        {zones.map((zone) => (
          <option key={zone} value={zone}>
            {zone.replaceAll("_", " ")}
          </option>
        ))}
      </select>
      {now ? (
        <p id={`${id}-now`} className="mt-1 text-xs text-[var(--color-text-secondary)]">
          It is {now} there now.
        </p>
      ) : null}
    </>
  );
}

export function CurrencySelect({ value, onValueChange, ...select }: SelectProps) {
  const currencies = useMemo(() => {
    const names = new Intl.DisplayNames(["en"], { type: "currency" });
    const label = (code: string) => (/^[A-Z]{3}$/.test(code) ? (names.of(code) ?? code) : code);
    return withKept(
      Intl.supportedValuesOf("currency").filter((code) => !isPast(label(code))),
      value,
    ).map((code) => ({ code, name: label(code) }));
  }, [value]);
  return (
    <select {...select} value={value} onChange={(event) => onValueChange(event.target.value)}>
      {value ? null : <option value="">Choose a currency</option>}
      {currencies.map(({ code, name }) => (
        <option key={code} value={code}>
          {name === code ? code : `${code} (${name})`}
        </option>
      ))}
    </select>
  );
}
