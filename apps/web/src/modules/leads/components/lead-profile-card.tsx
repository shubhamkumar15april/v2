"use client";

import React, { useState } from "react";
import { PersonDetailsFields, PersonDetailsList } from "@/modules/members";
import { formatDate, formatStatus } from "@/shared/lib/format";
import {
  detailsFromDraft,
  draftOfDetails,
  personDetailsProblem,
  type PersonDetails,
} from "@/shared/lib/person-details";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import type { EditMode } from "@/shared/ui/edit-mode";
import { FormSection } from "@/shared/ui/form-section";
import { Notice, fieldClass } from "@/shared/ui/notice";
import { RequiredMark } from "@/shared/ui/required-mark";
import type { LeadDetail, LeadEdit } from "../api/leads";
import { LEAD_SOURCES } from "../lib/sources";

interface LeadProfileProps {
  lead: LeadDetail;
  today: string;
  /** Resolves to an error message, or null when saved. */
  onSave: (values: LeadEdit) => Promise<string | null>;
}

/** Who is asking and how to reach them: read-only until Edit mode is on. */
export function LeadProfileCard({ mode, ...props }: LeadProfileProps & { mode: EditMode }) {
  if (mode.on) return <LeadProfileForm {...props} onTyping={mode.markDirty} onCancel={mode.finish} />;
  const { lead, today } = props;
  return (
    <Card className="space-y-4">
      <CardTitle>Enquiry details</CardTitle>
      <p className="text-sm text-[var(--color-text-secondary)]">
        Heard about us from {formatStatus(lead.source)}
        {lead.followUpOn ? ` · Follow up on ${formatDate(lead.followUpOn)}` : ""}
      </p>
      <PersonDetailsList person={lead} details={lead.details as PersonDetails | null} today={today} />
    </Card>
  );
}

function LeadProfileForm({
  lead,
  today,
  onSave,
  onTyping,
  onCancel,
}: LeadProfileProps & { onTyping: () => void; onCancel: () => void }) {
  const [draft, setDraft] = useState({
    firstName: lead.firstName,
    lastName: lead.lastName,
    phone: lead.phone,
    email: lead.email ?? "",
    source: lead.source,
    followUpOn: lead.followUpOn ?? "",
  });
  const [details, setDetails] = useState(() => draftOfDetails(lead.details as PersonDetails | null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const problem = lead.details ? personDetailsProblem(details, today) : null;
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      // An emptied email or follow-up date is sent as "", which clears it; null would leave it as it was.
      setError(
        await onSave({
          firstName: draft.firstName.trim(),
          lastName: draft.lastName.trim(),
          phone: draft.phone.trim(),
          email: draft.email.trim(),
          source: draft.source,
          followUpOn: draft.followUpOn,
          ...(lead.details ? { details: detailsFromDraft(details) } : {}),
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const input = (key: keyof typeof draft, label: string, type = "text", required = false) => (
    <div>
      <label htmlFor={`lead-edit-${key}`} className="mb-1 block text-xs font-medium">
        {label}
        {required ? <RequiredMark /> : null}
      </label>
      <input
        id={`lead-edit-${key}`}
        type={type}
        required={required}
        autoComplete="off"
        value={draft[key]}
        onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
        className={fieldClass}
      />
    </div>
  );
  const knownSource = LEAD_SOURCES.some((source) => source.id === draft.source);

  return (
    <Card>
      <CardTitle className="mb-3">Edit enquiry</CardTitle>
      <form onSubmit={(event) => void submit(event)} onChange={onTyping} className="space-y-5">
        <FormSection title="Contact details" hint="Email is optional for an enquiry.">
          {input("firstName", "First name", "text", true)}
          {input("lastName", "Last name", "text", true)}
          {input("phone", "Mobile number", "tel", true)}
          {input("email", "Email", "email")}
          <div>
            <label htmlFor="lead-edit-source" className="mb-1 block text-xs font-medium">
              Heard about us from
            </label>
            <select
              id="lead-edit-source"
              value={draft.source}
              onChange={(event) => setDraft((current) => ({ ...current, source: event.target.value }))}
              className={fieldClass}
            >
              {knownSource ? null : <option value={draft.source}>{formatStatus(draft.source)}</option>}
              {LEAD_SOURCES.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.label}
                </option>
              ))}
            </select>
          </div>
          {input("followUpOn", "Follow up on", "date")}
        </FormSection>
        {lead.details ? (
          <PersonDetailsFields
            value={details}
            onChange={(patch) => setDetails((current) => ({ ...current, ...patch }))}
            today={today}
          />
        ) : (
          <p className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
            Date of birth, address, relative and emergency contact open here after the next database update.
          </p>
        )}
        <Notice tone="error">{error}</Notice>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>
            Save changes
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
