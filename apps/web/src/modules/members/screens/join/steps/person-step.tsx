"use client";

import React, { useEffect, useRef } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { RequiredMark } from "@/shared/ui/required-mark";
import type { LeadDetail } from "@/modules/leads";
import { formatMoneyMinor } from "@/shared/lib/format";
import { DuplicateCheck, DuplicateMembers, useDuplicateMembers } from "../../../components/duplicate-members";
import { PersonDetailsFields } from "../../../components/person-details-fields";
import { NextButton, StepActions, SummaryRow } from "../enroll-pay-parts";
import { detailsFromSearch, type MemberDraft, type PersonKind } from "../enroll-pay-model";
import { JoinAlert, JoinLoading, joinInputClass, joinLabelClass, type JoinMember } from "../join-flow";
import { PersonSearch } from "./person-search";

export interface PersonStepProps {
  /** The branch's current day. */
  today: string;
  kind: PersonKind;
  onKindChange: (kind: PersonKind) => void;
  details: MemberDraft;
  onDetailsChange: (patch: Partial<MemberDraft>) => void;
  /** Only the Owner may save a phone number another member already has. */
  canShareDuplicatePhone: boolean;
  memberId: string;
  onMemberChange: (memberId: string) => void;
  member: { value: JoinMember | null; loading: boolean; error: string | null };
  leadId: string;
  onLeadChange: (leadId: string) => void;
  lead: { value: LeadDetail | null; loading: boolean; error: string | null };
  leadEmail: string;
  onLeadEmailChange: (email: string) => void;
  /** The desk confirmed that the lead is the member who has the same phone number. */
  linkConfirmed: boolean;
  onLinkConfirmedChange: (confirmed: boolean) => void;
  problem: string | null;
  busy: boolean;
  onNext: () => void;
  onSaveOnly: () => void;
  onCancel: () => void;
  /** The branch checks and running summary, shown beside the form. */
  aside: React.ReactNode;
}

/** Step 1: who is enrolling. One search finds a member or an enquiry; when nobody is found, a new member is typed. */
export function PersonStep(props: PersonStepProps) {
  const { kind, details, busy } = props;
  const duplicates = useDuplicateMembers(kind === "new" ? details : NOTHING_TYPED);
  const alreadyMember = kind === "existing" || Boolean(props.lead.value?.convertedMemberId);
  const form = useRef<HTMLFormElement>(null);
  const shownKind = useRef(kind);
  // Choosing someone replaces the search, so the keyboard moves on with it.
  useEffect(() => {
    if (shownKind.current === kind) return;
    shownKind.current = kind;
    form.current?.querySelector<HTMLElement>("[data-step-focus]")?.focus();
  }, [kind]);
  const searchAgain = () => {
    props.onMemberChange("");
    props.onLeadChange("");
    props.onKindChange("search");
  };
  return (
    <div className="grid items-start gap-6 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
      <form
        ref={form}
        className="@container min-w-0"
        onSubmit={(e) => {
          e.preventDefault();
          props.onNext();
        }}
      >
        <Card className="space-y-4">
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
            <CardTitle
              tabIndex={-1}
              data-step-focus={kind === "existing" || kind === "lead" || undefined}
              className="outline-none"
            >
              {kind === "new" ? "New member" : "Who is enrolling?"}
            </CardTitle>
            {kind === "search" ? null : (
              <button
                type="button"
                onClick={searchAgain}
                disabled={busy}
                className="min-h-11 text-sm font-medium text-[var(--color-accent-text)] hover:underline sm:min-h-9"
              >
                {kind === "new" ? "Search again" : "Choose someone else"}
              </button>
            )}
          </div>

          {kind === "search" ? (
            <PersonSearch
              onMember={(id) => {
                props.onMemberChange(id);
                props.onKindChange("existing");
              }}
              onLead={(id) => {
                props.onLeadChange(id);
                props.onKindChange("lead");
              }}
              onNew={(query) => {
                props.onDetailsChange(detailsFromSearch(query));
                props.onKindChange("new");
              }}
            />
          ) : null}
          {kind === "new" ? (
            <NewMemberFields
              details={details}
              today={props.today}
              onChange={props.onDetailsChange}
              offerSharedPhone={
                props.canShareDuplicatePhone && (duplicates.hasPhoneConflict || details.allowDuplicatePhone)
              }
            />
          ) : null}
          {kind === "existing" ? <ExistingMember {...props} /> : null}
          {kind === "lead" ? <LeadPerson {...props} /> : null}

          {props.problem ? <JoinAlert>{props.problem}</JoinAlert> : null}
          <StepActions
            onCancel={props.onCancel}
            busy={busy}
            save={
              alreadyMember || kind === "search"
                ? undefined
                : {
                    label: "Save member only",
                    onClick: (form) => {
                      if (!form || form.reportValidity()) props.onSaveOnly();
                    },
                  }
            }
          >
            {kind === "search" ? null : <NextButton to="plan" disabled={busy} />}
          </StepActions>
        </Card>
      </form>
      <div className="min-w-0 space-y-5">
        {kind === "new" ? (
          <>
            <DuplicateCheck {...duplicates} />
            <DuplicateMembers
              {...duplicates}
              actionLabel="Enroll this member"
              onUse={(memberId) => {
                props.onMemberChange(memberId);
                props.onKindChange("existing");
              }}
            />
          </>
        ) : null}
        {props.aside}
      </div>
    </div>
  );
}

const NOTHING_TYPED = { firstName: "", lastName: "", phone: "", email: "" };

function NewMemberFields({
  details,
  today,
  onChange,
  offerSharedPhone,
}: {
  details: MemberDraft;
  today: string;
  onChange: (patch: Partial<MemberDraft>) => void;
  offerSharedPhone: boolean;
}) {
  return (
    <div className="space-y-5">
      <div role="group" aria-label="Contact details" className="grid gap-4 @lg:grid-cols-2">
        <TextField
          id="first-name"
          label="First name"
          stepFocus
          value={details.firstName}
          onChange={(firstName) => onChange({ firstName })}
        />
        <TextField
          id="last-name"
          label="Last name"
          value={details.lastName}
          onChange={(lastName) => onChange({ lastName })}
        />
        <TextField
          id="phone"
          type="tel"
          label="Mobile number"
          placeholder="+919000000099"
          value={details.phone}
          onChange={(phone) => onChange({ phone })}
        />
        <TextField
          id="email"
          type="email"
          label="Email"
          placeholder="name@example.com"
          value={details.email}
          onChange={(email) => onChange({ email })}
        />
        {offerSharedPhone ? (
          <div className="col-span-full space-y-2 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs">
            <label className="inline-flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={details.allowDuplicatePhone}
                onChange={(e) => onChange({ allowDuplicatePhone: e.target.checked })}
              />
              <span>Two members share this phone number (Owner only)</span>
            </label>
            {details.allowDuplicatePhone ? (
              <input
                aria-label="Why the phone number is shared"
                required
                placeholder="Reason, for example: family shares one number"
                value={details.duplicatePhoneReason}
                onChange={(e) => onChange({ duplicatePhoneReason: e.target.value })}
                className={joinInputClass}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      <PersonDetailsFields
        value={details.more}
        onChange={(patch) => onChange({ more: { ...details.more, ...patch } })}
        today={today}
        collapsible
        notesFilled={details.notes !== ""}
        hint="Optional. Can be added later from the member's profile."
      >
        <label htmlFor="notes" className={joinLabelClass}>
          Notes
        </label>
        <textarea
          id="notes"
          rows={2}
          value={details.notes}
          onChange={(e) => onChange({ notes: e.target.value })}
          placeholder="Anything the desk should know"
          className="field w-full"
        />
      </PersonDetailsFields>
    </div>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  stepFocus = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "tel" | "email";
  placeholder?: string;
  /** Takes the focus when this form replaces the search. */
  stepFocus?: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className={joinLabelClass}>
        {label}
        <RequiredMark />
      </label>
      <input
        id={id}
        type={type}
        required
        data-step-focus={stepFocus || undefined}
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={joinInputClass}
      />
    </div>
  );
}

function ExistingMember({ member }: PersonStepProps) {
  return (
    <div className="space-y-3">
      {member.error ? <JoinAlert>{member.error}</JoinAlert> : null}
      {member.loading ? <JoinLoading label="Loading member..." /> : null}
      {member.value ? (
        <dl className="rounded-xl border border-[var(--color-border)] px-4 py-1 text-xs">
          <SummaryRow term="Name" value={`${member.value.displayName} · ${member.value.memberCode}`} />
          <SummaryRow term="Mobile" value={member.value.phone ?? "—"} />
          {member.value.outstandingMinor > 0 ? (
            <SummaryRow
              term="Already due"
              value={formatMoneyMinor(member.value.outstandingMinor, member.value.currency)}
            />
          ) : null}
        </dl>
      ) : null}
    </div>
  );
}

function LeadPerson({ lead, leadEmail, onLeadEmailChange, linkConfirmed, onLinkConfirmedChange }: PersonStepProps) {
  const match = lead.value?.matchingExistingMembers[0] ?? null;
  return (
    <div className="space-y-3">
      {lead.error ? <JoinAlert>{lead.error}</JoinAlert> : null}
      {lead.loading ? <JoinLoading label="Loading lead..." /> : null}
      {lead.value ? (
        <>
          <dl className="rounded-xl border border-[var(--color-border)] px-4 py-1 text-xs">
            <SummaryRow term="Enquiry" value={`${lead.value.firstName} ${lead.value.lastName}`} />
            <SummaryRow term="Mobile" value={lead.value.phone} />
            {lead.value.email ? <SummaryRow term="Email" value={lead.value.email} /> : null}
          </dl>
          {lead.value.convertedMemberId ? (
            <p className="text-sm text-[var(--color-text-secondary)]">
              This lead is already a member. Continue to add a plan.
            </p>
          ) : match ? (
            <label className="flex items-start gap-2 rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]">
              <input
                type="checkbox"
                className="mt-1"
                checked={linkConfirmed}
                onChange={(e) => onLinkConfirmedChange(e.target.checked)}
              />
              <span>
                This mobile number belongs to <strong>{match.displayName}</strong> ({match.memberCode}). It is the same
                person: link the lead to that member.
              </span>
            </label>
          ) : !lead.value.email ? (
            <div className="max-w-sm">
              <TextField
                id="lead-email"
                type="email"
                label="Member email"
                placeholder="name@example.com"
                value={leadEmail}
                onChange={onLeadEmailChange}
              />
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                This lead has no email, and members need one.
              </p>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
