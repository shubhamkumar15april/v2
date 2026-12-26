"use client";

import React, { useId } from "react";
import { GENDERS, RELATIONS, type PersonDetailKey, type PersonDetailsDraft } from "@/shared/lib/person-details";
import { FORM_WIDE, FormSection, OptionalSection } from "@/shared/ui/form-section";
import { fieldClass } from "@/shared/ui/notice";

const labelClass = "mb-1 block text-xs font-medium";

/**
 * The optional details of a new member, an enquiry or a profile being edited, one section each: personal details,
 * family member, emergency contact, goal. `children` (the record's notes) join the last section.
 */
export function PersonDetailsFields({
  value,
  onChange,
  today,
  hint = "Optional.",
  collapsible = false,
  notesFilled = false,
  email,
  withGoal = true,
  children,
}: {
  value: PersonDetailsDraft;
  onChange: (patch: Partial<PersonDetailsDraft>) => void;
  /** The latest date of birth that can be picked. */
  today: string;
  hint?: string;
  /** Each section is one line with "Add" until it is opened or holds something. */
  collapsible?: boolean;
  /** Whether `children` holds something, so its section stays open. */
  notesFilled?: boolean;
  /** An email field to fold into the first section, for a form that does not ask for it up front. */
  email?: { field: React.ReactNode; filled: boolean };
  /** False when the form asks for the goal itself. */
  withGoal?: boolean;
  children?: React.ReactNode;
}) {
  const id = useId();
  const relations = `${id}-relations`;
  /** `name` tells two fields with the same short label apart for screen readers ("Emergency contact name"). */
  const text = (
    key: PersonDetailKey,
    label: string,
    {
      name,
      ...input
    }: { name?: string; type?: string; maxLength?: number; placeholder?: string; list?: string; max?: string } = {},
  ) => (
    <div>
      <label htmlFor={`${id}-${key}`} className={labelClass}>
        {label}
      </label>
      <input
        id={`${id}-${key}`}
        aria-label={name}
        autoComplete="off"
        value={value[key]}
        onChange={(event) => onChange({ [key]: event.target.value })}
        className={fieldClass}
        {...input}
      />
    </div>
  );

  const filled = (...keys: PersonDetailKey[]) => keys.some((key) => value[key] !== "");
  const Section = collapsible ? OptionalSection : FormSection;

  return (
    <>
      {collapsible ? (
        <h3 className="border-t border-[var(--color-border)] pt-5 text-sm font-semibold">Optional details</h3>
      ) : null}
      <Section
        filled={Boolean(email?.filled) || filled("dateOfBirth", "gender", "address")}
        title={email ? "Email and personal details" : "Personal details"}
        hint={hint}
      >
        {email?.field}
        {text("dateOfBirth", "Date of birth", { type: "date", max: today })}
        <div>
          <label htmlFor={`${id}-gender`} className={labelClass}>
            Gender
          </label>
          <select
            id={`${id}-gender`}
            value={value.gender}
            onChange={(event) => onChange({ gender: event.target.value })}
            className={fieldClass}
          >
            <option value="">Not given</option>
            {GENDERS.map((gender) => (
              <option key={gender.id} value={gender.id}>
                {gender.label}
              </option>
            ))}
          </select>
        </div>
        <div className={FORM_WIDE}>
          {text("address", "Home address", { maxLength: 300, placeholder: "House, street, area, city, PIN code" })}
        </div>
      </Section>

      <Section
        filled={filled("relativeName", "relativeRelation")}
        title="Family member"
        hint="Optional. Father, mother, husband, wife or guardian."
      >
        {text("relativeName", "Full name", { name: "Family member full name", maxLength: 120 })}
        {text("relativeRelation", "Relationship", {
          name: "Family member relationship",
          maxLength: 40,
          list: relations,
          placeholder: "e.g. Father",
        })}
      </Section>

      <Section
        filled={filled("emergencyName", "emergencyPhone", "emergencyRelation")}
        title="Emergency contact"
        hint="Optional. Whom to call if something happens at the gym."
      >
        {text("emergencyName", "Full name", { name: "Emergency contact full name", maxLength: 120 })}
        {text("emergencyPhone", "Phone number", {
          name: "Emergency contact phone number",
          type: "tel",
          maxLength: 80,
          placeholder: "+919000000099",
        })}
        {text("emergencyRelation", "Relationship", {
          name: "Emergency contact relationship",
          maxLength: 40,
          list: relations,
          placeholder: "e.g. Wife",
        })}
      </Section>

      {withGoal || children ? (
        <Section
          filled={notesFilled || (withGoal && filled("goal"))}
          title={!withGoal ? "Notes" : children ? "Goal and notes" : "Goal"}
          hint="Optional."
        >
          {withGoal ? (
            <div className={FORM_WIDE}>
              {text("goal", "Fitness goal", { maxLength: 200, placeholder: "Weight loss, strength, general fitness…" })}
            </div>
          ) : null}
          {children ? <div className={FORM_WIDE}>{children}</div> : null}
        </Section>
      ) : null}

      <datalist id={relations}>
        {RELATIONS.map((relation) => (
          <option key={relation} value={relation} />
        ))}
      </datalist>
    </>
  );
}
