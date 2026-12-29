"use client";

import React, { useEffect, useState } from "react";
import { waitingText } from "@/shared/api/approvals";
import { useApiRead } from "@/shared/api/use-api-read";
import { useSession } from "@/shared/auth/session-context";
import { SearchField } from "@/shared/ui/filter-bar";
import { ReadSection } from "@/shared/ui/read-section";
import { findPeople, giveRole, type Organization } from "../../api/roles";
import { ConfirmedForm } from "@/shared/ui/confirmed-form";
import { LastDayField } from "./last-day-form";
import { RoleFields, firstPlace } from "./role-fields";

type Person = { id: string; displayName: string; email: string };

/** Searches people who have an account and keeps the chosen one. */
function PersonPicker({ chosen, onChoose }: { chosen: Person | null; onChoose: (person: Person) => void }) {
  const { user } = useSession();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);
  const read = useApiRead(`people:${q}`, (apiFetch) => findPeople(apiFetch, q), "People could not be loaded.");
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-xs font-medium">Person</legend>
      <SearchField
        label="Search people by name or email"
        value={text}
        onChange={setText}
        placeholder="Name or email…"
      />
      <ReadSection read={read} label="people" rows={3} placeholderClassName="min-h-32">
        {(people) => {
          const others = people.filter((person) => person.id !== user?.id && person.status === "active");
          if (!others.length)
            return <p className="text-sm text-[var(--color-text-secondary)]">Nobody matches. Invite them instead.</p>;
          return (
            <ul className="max-h-56 divide-y divide-[var(--color-border)] overflow-y-auto rounded-xl border border-[var(--color-border)]">
              {others.map((person) => (
                <li key={person.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-[var(--color-bg-subtle)]">
                    <input
                      type="radio"
                      name="person"
                      checked={chosen?.id === person.id}
                      onChange={() => onChoose(person)}
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{person.displayName}</span>
                      <span className="block truncate text-xs text-[var(--color-text-secondary)]">{person.email}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          );
        }}
      </ReadSection>
    </fieldset>
  );
}

/** Gives a person who already has an account a role, or hands them the Organization Head role. */
export function GiveRoleForm({
  organization,
  handOver,
  onClose,
  onSaved,
}: {
  organization: Organization;
  handOver: boolean;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const [person, setPerson] = useState<Person | null>(null);
  const [place, setPlace] = useState(() => firstPlace(organization.assignable));
  const [lastDay, setLastDay] = useState("");
  const roleName = organization.assignable.find((role) => role.role === place.role)?.roleName ?? "the role";
  return (
    <ConfirmedForm
      idPrefix="give-role"
      title={handOver ? "Hand over the Organization Head role" : "Give a role"}
      description={
        handOver
          ? "The person you choose becomes the Organization Head and you become an Owner. Only they can give it back."
          : "For people who already have an account. It works from their next click."
      }
      submitLabel={handOver ? "Hand over the role" : "Give the role"}
      danger={handOver}
      disabled={!person}
      onClose={onClose}
      onSubmit={async (stepUp) => {
        if (!person) return;
        const waits = await giveRole(
          apiFetch,
          handOver
            ? { userId: person.id, role: "org_head", branchId: null, handOver: true }
            : { userId: person.id, ...place, ...(lastDay && place.role !== "org_head" ? { lastDay } : {}) },
          stepUp,
        );
        await onSaved(
          waits
            ? waitingText(waits)
            : handOver
              ? `${person.displayName} is now the Organization Head. You are an Owner.`
              : `${person.displayName} now has the ${roleName} role.`,
        );
      }}
    >
      <PersonPicker chosen={person} onChoose={setPerson} />
      {handOver ? null : (
        <>
          <RoleFields
            idPrefix="give-role"
            organization={organization}
            assignable={organization.assignable}
            value={place}
            onChange={setPlace}
          />
          {place.role === "org_head" ? null : (
            <LastDayField idPrefix="give-role" value={lastDay} onChange={setLastDay} />
          )}
        </>
      )}
    </ConfirmedForm>
  );
}
