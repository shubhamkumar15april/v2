"use client";

import React, { useState } from "react";
import { isWaiting, waitingText } from "@/shared/api/approvals";
import { useSession } from "@/shared/auth/session-context";
import { fieldClass } from "@/shared/ui/notice";
import { RequiredMark } from "@/shared/ui/required-mark";
import { invitePerson, type Invitation, type Organization } from "../../api/roles";
import { ConfirmedForm } from "@/shared/ui/confirmed-form";
import { RoleFields, firstPlace } from "./role-fields";

/** Invites somebody by email address. The answer is a link, shown once, that the inviter passes on. */
export function InviteForm({
  organization,
  onClose,
  onInvited,
  onWaiting,
}: {
  organization: Organization;
  onClose: () => void;
  onInvited: (invitation: Invitation, token: string, emailed: boolean) => Promise<void>;
  /** A second person has to approve it first; they get the link. */
  onWaiting: (message: string) => Promise<void>;
}) {
  const { apiFetch } = useSession();
  // The Head role is handed to somebody who is already here, so an invitation offers the roles below it.
  const assignable = organization.assignable.filter((role) => role.role !== "org_head");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [place, setPlace] = useState(() => firstPlace(assignable));
  return (
    <ConfirmedForm
      idPrefix="invite"
      title="Invite a person"
      description="They get a link by email when this branch has a messaging gateway; you can also pass it on yourself. It works once, for 7 days. Somebody new also needs the code we send to this email address."
      submitLabel="Create the invitation"
      disabled={!displayName.trim() || !email.trim()}
      onClose={onClose}
      onSubmit={async (stepUp) => {
        const answer = await invitePerson(
          apiFetch,
          { displayName: displayName.trim(), email: email.trim(), ...place },
          stepUp,
        );
        if (isWaiting(answer)) {
          await onWaiting(`${waitingText(answer.approval)} Whoever approves it gets the invitation's link.`);
          return;
        }
        await onInvited(answer.invitation, answer.token, answer.emailed);
      }}
    >
      {organization.emailCodes ? null : (
        <p role="note" className="text-xs text-[var(--color-text-secondary)]">
          Email codes are not set up, so only people who already have a login can accept. For somebody new, create the
          login in Accounts.
        </p>
      )}
      <div>
        <label htmlFor="invite-name" className="mb-1 block text-xs font-medium">
          Name
          <RequiredMark />
        </label>
        <input
          id="invite-name"
          required
          maxLength={200}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          className={fieldClass}
        />
      </div>
      <div>
        <label htmlFor="invite-email" className="mb-1 block text-xs font-medium">
          Email
          <RequiredMark />
        </label>
        <input
          id="invite-email"
          type="email"
          required
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={fieldClass}
        />
      </div>
      <RoleFields
        idPrefix="invite"
        organization={organization}
        assignable={assignable}
        value={place}
        onChange={setPlace}
      />
    </ConfirmedForm>
  );
}
