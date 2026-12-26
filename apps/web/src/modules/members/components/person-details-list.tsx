import React from "react";
import { GENDERS, ageOn, type PersonDetails } from "@/shared/lib/person-details";
import { cn } from "@/shared/lib/utils";
import { formatDate } from "@/shared/lib/format";

const linkClass = "text-[var(--color-accent-text)] hover:underline";
const phoneLink = (phone: string | null) =>
  phone ? (
    <a href={`tel:${phone}`} className={linkClass}>
      {phone}
    </a>
  ) : null;

/** One titled block of facts. A fact without a value says so, so nobody wonders whether it failed to load. */
function Group({
  title,
  facts,
  pairs = false,
}: {
  title: string;
  facts: readonly (readonly [string, React.ReactNode])[];
  /** Short facts: two side by side while the groups are stacked, as on a phone. */
  pairs?: boolean;
}) {
  return (
    <section className="min-w-0">
      <h3 className="border-b border-[var(--color-border)] pb-1.5 text-sm font-semibold text-[var(--color-text-primary)]">
        {title}
      </h3>
      <dl className={cn("mt-2.5 grid gap-2.5", pairs && "grid-cols-2 @lg:grid-cols-1")}>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-[var(--color-text-secondary)]">{label}</dt>
            <dd className="mt-0.5 text-sm break-words whitespace-pre-line text-[var(--color-text-primary)]">
              {value || <span className="text-[var(--color-text-secondary)]">Not given</span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * The read-only details of a member or an enquiry, in the same groups as the form. `details` is null when the database
 * is still waiting for the update that stores them; the contact lines are shown either way.
 */
export function PersonDetailsList({
  person,
  details,
  today,
  notes,
}: {
  person: { phone: string | null; email: string | null };
  details: PersonDetails | null;
  today: string;
  /** Left out where the record has no notes (enquiries). */
  notes?: string | null;
}) {
  const hasNotes = notes !== undefined;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-8 gap-y-6">
      <Group
        title="Contact"
        facts={[
          ["Mobile number", phoneLink(person.phone)],
          [
            "Email",
            person.email ? (
              <a href={`mailto:${person.email}`} className={linkClass}>
                {person.email}
              </a>
            ) : null,
          ],
          ...(details ? ([["Home address", details.address]] as const) : []),
        ]}
      />
      {details ? (
        <>
          <Group
            title="Personal"
            pairs
            facts={[
              [
                "Date of birth",
                details.dateOfBirth
                  ? `${formatDate(details.dateOfBirth)} (age ${ageOn(details.dateOfBirth, today)})`
                  : null,
              ],
              ["Gender", GENDERS.find((gender) => gender.id === details.gender)?.label],
            ]}
          />
          <Group
            title="Family member"
            pairs
            facts={[
              ["Full name", details.relativeName],
              ["Relationship", details.relativeRelation],
            ]}
          />
          <Group
            title="Emergency contact"
            pairs
            facts={[
              ["Full name", details.emergencyName],
              ["Phone number", phoneLink(details.emergencyPhone)],
              ["Relationship", details.emergencyRelation],
            ]}
          />
        </>
      ) : null}
      {details || hasNotes ? (
        <Group
          title={!details ? "Notes" : hasNotes ? "Goal and notes" : "Goal"}
          facts={[
            ...(details ? ([["Fitness goal", details.goal]] as const) : []),
            ...(hasNotes ? ([["Notes", notes]] as const) : []),
          ]}
        />
      ) : null}
    </div>
  );
}
