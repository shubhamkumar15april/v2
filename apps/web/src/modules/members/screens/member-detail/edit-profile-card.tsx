"use client";

// The member's profile: read-only until Edit mode is on, then a form for names, contact details, the optional details,
// notes and the owner's duplicate-phone override.
import React, { useState } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { FORM_WIDE, FormSection } from "@/shared/ui/form-section";
import { fieldClass } from "@/shared/ui/notice";
import { RequiredMark } from "@/shared/ui/required-mark";
import type { EditMode } from "@/shared/ui/edit-mode";
import {
  detailsFromDraft,
  draftOfDetails,
  personDetailsProblem,
  type PersonDetails,
} from "@/shared/lib/person-details";
import { PersonDetailsFields } from "../../components/person-details-fields";
import { PersonDetailsList } from "../../components/person-details-list";

export interface MemberProfileEdit {
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  /** Left out while the database can't store them. */
  details?: PersonDetails;
  allowDuplicatePhone?: boolean;
  duplicatePhoneReason?: string | null;
}

interface ProfileCardProps {
  profile: Omit<MemberProfileEdit, "details"> & { details: PersonDetails | null };
  /** The branch's current day. */
  today: string;
  canShareNumber: boolean;
  busy: boolean;
  onSave: (values: MemberProfileEdit) => void;
}

export function ProfileCard({ mode, ...props }: ProfileCardProps & { mode: EditMode }) {
  if (mode.on) return <EditProfileForm {...props} onTyping={mode.markDirty} onCancel={mode.finish} />;
  const { profile, today } = props;
  return (
    <Card id="profile" className="space-y-4">
      <CardTitle>Profile</CardTitle>
      <PersonDetailsList person={profile} details={profile.details} today={today} notes={profile.notes} />
    </Card>
  );
}

/** Mounts when Edit mode goes on, seeded from the saved profile. `onSave` gets trimmed values. */
function EditProfileForm({
  profile,
  today,
  canShareNumber,
  busy,
  onSave,
  onTyping,
  onCancel,
}: ProfileCardProps & { onTyping: () => void; onCancel: () => void }) {
  const [firstName, setFirstName] = useState(profile.firstName);
  const [lastName, setLastName] = useState(profile.lastName);
  const [phone, setPhone] = useState(profile.phone ?? "");
  const [email, setEmail] = useState(profile.email ?? "");
  const [notes, setNotes] = useState(profile.notes ?? "");
  const [details, setDetails] = useState(() => draftOfDetails(profile.details));
  const [problem, setProblem] = useState<string | null>(null);
  const [allowDuplicate, setAllowDuplicate] = useState(Boolean(profile.allowDuplicatePhone));
  const [duplicateReason, setDuplicateReason] = useState(profile.duplicatePhoneReason ?? "");

  const notesField = (
    <>
      <label htmlFor="edit-notes" className="mb-1 block text-xs font-medium">
        Notes
      </label>
      <textarea
        id="edit-notes"
        rows={2}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        className="field w-full"
      />
    </>
  );

  return (
    <Card id="profile">
      <CardTitle className="mb-4">Edit member profile</CardTitle>
      <form
        onChange={onTyping}
        onSubmit={(e) => {
          e.preventDefault();
          const found = profile.details ? personDetailsProblem(details, today) : null;
          setProblem(found);
          if (found) return;
          onSave({
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            phone: phone.trim() || null,
            email: email.trim() || null,
            notes: notes.trim() || null,
            ...(profile.details ? { details: detailsFromDraft(details) } : {}),
            ...(canShareNumber
              ? {
                  allowDuplicatePhone: allowDuplicate,
                  duplicatePhoneReason: allowDuplicate ? duplicateReason.trim() : null,
                }
              : {}),
          });
        }}
        className="space-y-5"
      >
        <FormSection title="Contact details" hint="Needed for every member.">
          <div>
            <label htmlFor="edit-first-name" className="mb-1 block text-xs font-medium">
              First name
              <RequiredMark />
            </label>
            <input
              id="edit-first-name"
              required
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="edit-last-name" className="mb-1 block text-xs font-medium">
              Last name
              <RequiredMark />
            </label>
            <input
              id="edit-last-name"
              required
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="edit-phone" className="mb-1 block text-xs font-medium">
              Mobile number
              <RequiredMark />
            </label>
            <input
              id="edit-phone"
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+919000000099"
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="edit-email" className="mb-1 block text-xs font-medium">
              Email
              <RequiredMark />
            </label>
            <input
              id="edit-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="member@example.com"
              className={fieldClass}
            />
          </div>
        </FormSection>
        {profile.details ? (
          <PersonDetailsFields
            value={details}
            onChange={(patch) => setDetails((current) => ({ ...current, ...patch }))}
            today={today}
          >
            {notesField}
          </PersonDetailsFields>
        ) : (
          <p className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
            Date of birth, address, relative and emergency contact open here after the next database update.
          </p>
        )}
        {profile.details ? null : (
          <FormSection title="Notes" hint="Optional.">
            <div className={FORM_WIDE}>{notesField}</div>
          </FormSection>
        )}
        {canShareNumber ? (
          <div className="space-y-2 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs">
            <label className="inline-flex items-center gap-2 font-medium">
              <input type="checkbox" checked={allowDuplicate} onChange={(e) => setAllowDuplicate(e.target.checked)} />
              <span>Owner override: allow duplicate branch phone number</span>
            </label>
            {allowDuplicate ? (
              <input
                aria-label="Duplicate phone override reason"
                required
                placeholder="Required reason..."
                value={duplicateReason}
                onChange={(e) => setDuplicateReason(e.target.value)}
                className="field field-sm w-full"
              />
            ) : null}
          </div>
        ) : null}
        {problem ? (
          <p role="alert" className="text-sm text-[var(--color-danger-text)]">
            {problem}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? "Saving..." : "Save changes"}
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
