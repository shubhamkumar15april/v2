"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { DuplicateMembers, PersonDetailsFields, useDuplicateMembers } from "@/modules/members";
import { PageHeader } from "@/shared/layout/page-header";
import { MEMBERS_MENU, SecondaryLayout } from "@/shared/navigation";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { Notice, fieldClass as inputClass } from "@/shared/ui/notice";
import { RequiredMark } from "@/shared/ui/required-mark";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { EMPTY_PERSON_DETAILS, detailsFromDraft, hasDetails, personDetailsProblem } from "@/shared/lib/person-details";
import { useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { createLead } from "../api/leads";
import { LEAD_SOURCES } from "../lib/sources";

const EMPTY = {
  firstName: "",
  lastName: "",
  phone: "",
  email: "",
  source: "walk_in",
  followUpOn: "",
  more: EMPTY_PERSON_DETAILS,
};
type EnquiryDraft = typeof EMPTY;

function Field({
  id,
  label,
  required = false,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium">
        {label}
        {required ? <RequiredMark /> : null}
      </label>
      {children}
    </div>
  );
}

/** /leads/new: a new enquiry, the header's button. Saved as a lead; "Save and enroll" carries on to Enroll and pay. */
export default function LeadNewScreen() {
  const demo = isDemoMode();
  const router = useRouter();
  const { apiFetch } = useSession();
  const today = useBranchToday();
  const [draft, setDraft] = useState<EnquiryDraft>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const duplicates = useDuplicateMembers(draft);
  const set = (patch: Partial<EnquiryDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const setMore = (patch: Partial<EnquiryDraft["more"]>) =>
    setDraft((current) => ({ ...current, more: { ...current.more, ...patch } }));

  const save = async (then: "list" | "enroll") => {
    if (saving) return;
    if (!draft.firstName.trim() || !draft.lastName.trim()) {
      setError("First and last name cannot be blank.");
      return;
    }
    if (!draft.phone.trim()) {
      setError("Mobile number is required.");
      return;
    }
    const problem = personDetailsProblem(draft.more, today);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const lead = await createLead(apiFetch, {
        firstName: draft.firstName.trim(),
        lastName: draft.lastName.trim(),
        phone: draft.phone.trim(),
        email: draft.email.trim() || null,
        source: draft.source,
        followUpOn: draft.followUpOn || null,
        ...(hasDetails(draft.more) ? { details: detailsFromDraft(draft.more) } : {}),
      });
      const id = encodeURIComponent(lead.id);
      router.push(then === "enroll" ? `/members/new?leadId=${id}` : `/leads?created=${id}`);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create lead.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="New enquiry"
        breadcrumbs={[
          { label: "Members", href: "/members" },
          { label: "Leads", href: "/leads" },
          { label: "New enquiry" },
        ]}
      />
      <SecondaryLayout menu={MEMBERS_MENU} basePath="/members" focused>
        {demo ? (
          <Card>
            <p className="text-sm text-[var(--color-text-secondary)]">Enquiries are not part of the demo.</p>
          </Card>
        ) : (
          <div className="space-y-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void save("list");
              }}
            >
              <Card className="space-y-4">
                <CardTitle>Who is asking?</CardTitle>
                <div className="space-y-5">
                  <div
                    role="group"
                    aria-label="Enquiry details"
                    className="grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-3"
                  >
                    <Field id="first-name" label="First name" required>
                      <input
                        id="first-name"
                        required
                        autoComplete="off"
                        value={draft.firstName}
                        onChange={(e) => set({ firstName: e.target.value })}
                        className={inputClass}
                      />
                    </Field>
                    <Field id="last-name" label="Last name" required>
                      <input
                        id="last-name"
                        required
                        autoComplete="off"
                        value={draft.lastName}
                        onChange={(e) => set({ lastName: e.target.value })}
                        className={inputClass}
                      />
                    </Field>
                    <Field id="phone" label="Mobile number" required>
                      <input
                        id="phone"
                        type="tel"
                        required
                        autoComplete="off"
                        placeholder="+919000000099"
                        value={draft.phone}
                        onChange={(e) => set({ phone: e.target.value })}
                        className={inputClass}
                      />
                    </Field>
                    <Field id="lead-source" label="Heard about us from">
                      <select
                        id="lead-source"
                        value={draft.source}
                        onChange={(e) => set({ source: e.target.value })}
                        className={inputClass}
                      >
                        {LEAD_SOURCES.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field id="lead-follow-up" label="Follow up on">
                      <input
                        id="lead-follow-up"
                        type="date"
                        value={draft.followUpOn}
                        onChange={(e) => set({ followUpOn: e.target.value })}
                        className={inputClass}
                      />
                    </Field>
                    <Field id="lead-goal" label="Fitness goal">
                      <input
                        id="lead-goal"
                        autoComplete="off"
                        maxLength={200}
                        placeholder="Weight loss, strength, general fitness…"
                        value={draft.more.goal}
                        onChange={(e) => setMore({ goal: e.target.value })}
                        className={inputClass}
                      />
                    </Field>
                  </div>
                  <PersonDetailsFields
                    value={draft.more}
                    onChange={setMore}
                    collapsible
                    withGoal={false}
                    email={{
                      filled: draft.email !== "",
                      field: (
                        <Field id="email" label="Email">
                          <input
                            id="email"
                            type="email"
                            autoComplete="off"
                            placeholder="name@example.com"
                            value={draft.email}
                            onChange={(e) => set({ email: e.target.value })}
                            className={inputClass}
                          />
                        </Field>
                      ),
                    }}
                    today={today}
                    hint="Optional. Moves to the member when the enquiry joins."
                  />
                </div>
                {error ? <Notice tone="error">{error}</Notice> : null}
                <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--color-border)] pt-4">
                  <Button
                    type="button"
                    variant="ghost"
                    allowOffline
                    disabled={saving}
                    onClick={() => router.push("/leads")}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={saving}
                    onClick={(e) => {
                      if (e.currentTarget.form?.reportValidity() ?? true) void save("enroll");
                    }}
                  >
                    Save and enroll
                  </Button>
                  <Button type="submit" loading={saving}>
                    Save enquiry
                  </Button>
                </div>
              </Card>
            </form>
            <DuplicateMembers
              {...duplicates}
              actionLabel="Open profile"
              onUse={(memberId) => router.push(`/members/view?id=${encodeURIComponent(memberId)}`)}
            />
          </div>
        )}
      </SecondaryLayout>
    </div>
  );
}
