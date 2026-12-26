"use client";

import React, { useId, useState } from "react";
import { Button } from "./button";
import { fieldClass } from "./notice";
import { RequiredMark } from "./required-mark";

export interface RecordField<K extends string> {
  key: K;
  label: string;
  value: string | null | undefined;
  required?: boolean;
  type?: "text" | "tel" | "email";
  maxLength?: number;
}

/**
 * The short text fields of a saved record, shown while Edit mode is on. `onSave` gets every field trimmed (an empty
 * one is "") and answers an error message, or null when it was saved.
 */
export function RecordFieldsForm<K extends string>({
  name,
  fields,
  saveLabel = "Save changes",
  className = "grid gap-3",
  onSave,
}: {
  /** Names the form for screen readers ("Edit Gold annual"). */
  name: string;
  fields: readonly RecordField<K>[];
  saveLabel?: string;
  className?: string;
  onSave: (values: Record<K, string>) => Promise<string | null>;
}) {
  const id = useId();
  const saved = (field: RecordField<K>) => field.value ?? "";
  const [draft, setDraft] = useState<Partial<Record<K, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = fields.some((field) => (draft[field.key] ?? saved(field)).trim() !== saved(field));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !changed) return;
    const values = Object.fromEntries(
      fields.map((field) => [field.key, (draft[field.key] ?? saved(field)).trim()]),
    ) as Record<K, string>;
    const missing = fields.find((field) => field.required && !values[field.key]);
    if (missing) return setError(`${missing.label} is required.`);
    setBusy(true);
    setError(null);
    try {
      setError(await onSave(values));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form aria-label={name} onSubmit={(event) => void submit(event)} className="space-y-3">
      <div className={className}>
        {fields.map((field) => (
          <div key={field.key}>
            <label htmlFor={`${id}-${field.key}`} className="mb-1 block text-xs font-medium">
              {field.label}
              {field.required ? <RequiredMark /> : null}
            </label>
            <input
              id={`${id}-${field.key}`}
              type={field.type ?? "text"}
              required={field.required}
              maxLength={field.maxLength ?? 120}
              autoComplete="off"
              value={draft[field.key] ?? saved(field)}
              onChange={(event) => setDraft((current) => ({ ...current, [field.key]: event.target.value }))}
              className={fieldClass}
            />
          </div>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="sm" loading={busy} disabled={!changed}>
        {saveLabel}
      </Button>
    </form>
  );
}
