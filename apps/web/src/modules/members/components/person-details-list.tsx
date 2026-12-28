import React from "react";
import { GENDERS, ageOn, type PersonDetails } from "@/shared/lib/person-details";
import { formatDate } from "@/shared/lib/format";

const linkClass = "text-[var(--color-accent-text)] hover:underline";
const phoneLink = (phone: string | null) =>
  phone ? (
    <a href={`tel:${phone}`} className={linkClass}>
      {phone}
    </a>
  ) : null;

type Fact = readonly [label: string, value: React.ReactNode];

/** One titled block of the facts that are known; a block with none is left out. */
function Group({ title, facts }: { title: string; facts: readonly Fact[] }) {
  const known = facts.filter(([, value]) => value);
  if (known.length === 0) return null;
  return (
    <section className="min-w-0">
      <h3 className="border-b border-[var(--color-border)] pb-1.5 text-sm font-semibold text-[var(--color-text-primary)]">
        {title}
      </h3>
      <dl className="mt-2.5 grid gap-2.5">
        {known.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-[var(--color-text-secondary)]">{label}</dt>
            <dd className="mt-0.5 text-sm break-words whitespace-pre-line text-[var(--color-text-primary)]">{value}</dd>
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
  const groups: { title: string; facts: Fact[] }[] = [
    {
      title: "Contact",
      facts: [
        ["Mobile number", phoneLink(person.phone)],
        [
          "Email",
          person.email ? (
            <a href={`mailto:${person.email}`} className={linkClass}>
              {person.email}
            </a>
          ) : null,
        ],
        ...(details ? [["Home address", details.address] as const] : []),
      ],
    },
    ...(details
      ? [
          {
            title: "Personal",
            facts: [
              [
                "Date of birth",
                details.dateOfBirth
                  ? `${formatDate(details.dateOfBirth)} (age ${ageOn(details.dateOfBirth, today)})`
                  : null,
              ],
              ["Gender", GENDERS.find((gender) => gender.id === details.gender)?.label],
            ] satisfies Fact[],
          },
          {
            title: "Family member",
            facts: [
              ["Family member's name", details.relativeName],
              ["Relationship", details.relativeRelation],
            ] satisfies Fact[],
          },
          {
            title: "Emergency contact",
            facts: [
              ["Emergency contact's name", details.emergencyName],
              ["Emergency phone number", phoneLink(details.emergencyPhone)],
              ["Relationship", details.emergencyRelation],
            ] satisfies Fact[],
          },
        ]
      : []),
    {
      title: !details ? "Notes" : hasNotes ? "Goal and notes" : "Goal",
      facts: [
        ...(details ? [["Fitness goal", details.goal] as const] : []),
        ...(hasNotes ? [["Notes", notes] as const] : []),
      ],
    },
  ];
  const missing = [
    ...new Set(groups.flatMap((group) => group.facts.filter(([, value]) => !value).map(([label]) => label))),
  ];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-8 gap-y-6">
        {groups.map((group) => (
          <Group key={group.title} {...group} />
        ))}
      </div>
      {missing.length > 0 ? (
        <p className="text-sm text-[var(--color-text-secondary)]">Not given yet: {missing.join(", ")}.</p>
      ) : null}
    </div>
  );
}
