"use client";

import React, { useEffect, useState } from "react";
import { UserPlus } from "lucide-react";
import { accessRoles } from "@/generated/permissions";
import { useApiPages, useApiRead } from "@/shared/api/use-api-read";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { DemoData } from "@/shared/auth/demo-data";
import { useSession } from "@/shared/auth/session-context";
import { PageHeader } from "@/shared/layout/page-header";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { NoMatches } from "@/shared/ui/empty-state";
import { FilterBar, FilterSelect, SearchField } from "@/shared/ui/filter-bar";
import { LoadMore } from "@/shared/ui/list-footer";
import { Notice } from "@/shared/ui/notice";
import { ReadSection } from "@/shared/ui/read-section";
import { RecordFieldsForm } from "@/shared/ui/record-fields-form";
import { SkeletonCards } from "@/shared/ui/skeleton";
import {
  ROLES_PAGE_URL,
  confirmRole,
  endRole,
  getOrganization,
  listAssignments,
  listOpenInvitations,
  renameOrganization,
  type AssignmentFilter,
  type Organization,
  type RoleAssignment,
  type RolesPage,
} from "../api/roles";
import { AssignmentTable } from "../components/roles/assignment-table";
import { ConfirmedForm } from "@/shared/ui/confirmed-form";
import { GiveRoleForm } from "../components/roles/give-role-form";
import { InvitationLink, InvitationList } from "../components/roles/invitation-list";
import { InviteForm } from "../components/roles/invite-form";
import { LastDayForm } from "../components/roles/last-day-form";
import { LimitSummary, SafetyRulesForm } from "../components/roles/safety-rules-form";
import { PermissionsForm } from "../components/roles/permissions-form";

const NO_FILTER: AssignmentFilter = { q: "", role: "", branchId: "", review: "" };

type Open =
  | { form: "give" | "handOver" | "invite" | "rules" }
  | { form: "permissions" | "lastDay" | "end"; assignment: RoleAssignment }
  | { form: null };

function OrganizationCard({
  organization,
  editing,
  onRules,
  onSaved,
}: {
  organization: Organization;
  editing: boolean;
  onRules: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const { requireTwoStep, approveNewOwners, withoutTwoStep } = organization;
  const count = organization.branches.length;
  return (
    <Card className="space-y-2">
      <CardTitle>{organization.name}</CardTitle>
      <p className="text-sm text-[var(--color-text-secondary)]">
        {count === 1 ? "1 branch" : `${count} branches`}: {organization.branches.map((b) => b.name).join(", ")}
      </p>
      <dl className="grid gap-x-6 gap-y-2 border-t border-[var(--color-border)] pt-3 text-sm @lg:grid-cols-2">
        <div>
          <dt className="font-medium">Two-step sign-in</dt>
          <dd className="text-[var(--color-text-secondary)]">
            {requireTwoStep ? "Required for the Organization Head, Owners and Managers." : "Everybody's own choice."}
            {withoutTwoStep > 0 ? ` Not set up by ${withoutTwoStep}.` : ""}
          </dd>
        </div>
        <div>
          <dt className="font-medium">New Owners</dt>
          <dd className="text-[var(--color-text-secondary)]">
            {approveNewOwners ? "A second person approves them." : "One person can name them."}
          </dd>
        </div>
        <div>
          <dt className="font-medium">A second person approves</dt>
          <dd className="text-[var(--color-text-secondary)]">
            <LimitSummary organization={organization} />
          </dd>
        </div>
      </dl>
      {editing && organization.canRename ? (
        <Button type="button" size="sm" variant="secondary" onClick={onRules}>
          Change the safety rules
        </Button>
      ) : null}
      {editing && organization.canRename ? (
        <RecordFieldsForm
          key={organization.version}
          name="Rename the organization"
          fields={[{ key: "name", label: "Organization name", value: organization.name, required: true }]}
          saveLabel="Save name"
          onSave={async ({ name }) => {
            try {
              await renameOrganization(apiFetch, organization.version, name);
              await onSaved("Saved the organization's name.");
              return null;
            } catch (cause) {
              return cause instanceof Error ? cause.message : "The name could not be saved.";
            }
          }}
        />
      ) : null}
    </Card>
  );
}

function RolesView() {
  const { apiFetch, refreshSession } = useSession();
  const mode = useEditMode();
  const [filter, setFilter] = useState(NO_FILTER);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Open>({ form: null });
  const [saved, setSaved] = useState<string | null>(null);
  const [invited, setInvited] = useState<React.ComponentProps<typeof InvitationLink> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(
      () => setFilter((now) => (now.q === search.trim() ? now : { ...now, q: search.trim() })),
      250,
    );
    return () => clearTimeout(timer);
  }, [search]);

  const screen = useScreenRead<RolesPage>(ROLES_PAGE_URL, "organization");
  const organization = useApiRead(
    "organization",
    screen.feed("organization", getOrganization, { main: true }),
    "The organization could not be loaded.",
  );
  const filtered = Boolean(filter.q || filter.role || filter.branchId || filter.review);
  const firstAssignments = screen.pages("assignments", listAssignments(NO_FILTER));
  const assignments = useApiPages(
    `role-assignments:${JSON.stringify(filter)}`,
    filtered ? listAssignments(filter) : firstAssignments,
    "The roles could not be loaded.",
  );
  const invitations = useApiPages(
    "open-invitations",
    screen.pages("invitations", listOpenInvitations),
    "The invitations could not be loaded.",
  );

  const close = () => setOpen({ form: null });
  const onSaved = async (message: string) => {
    close();
    setInvited(null);
    setProblem(null);
    setSaved(message);
    await Promise.all([organization.reload(), assignments.reload(), invitations.reload()]);
  };

  const keep = async (assignment: RoleAssignment) => {
    try {
      await confirmRole(apiFetch, assignment);
      await onSaved(`${assignment.displayName} keeps the ${assignment.roleName} role.`);
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "That could not be saved. Try again.");
    }
  };

  const details = organization.data;
  const canGive = Boolean(details?.rolesReady && details.assignable.length > 0);
  const isHead = assignments.items.some((row) => row.own && row.role === "org_head");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles & assignments"
        subtitle="Who works here, in which role, and where"
        backHref="/settings"
        actions={
          canGive ? (
            <>
              <EditModeSwitch mode={mode} />
              <Button type="button" variant="secondary" onClick={() => setOpen({ form: "give" })}>
                Give a role
              </Button>
              <Button type="button" onClick={() => setOpen({ form: "invite" })}>
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                Invite a person
              </Button>
            </>
          ) : null
        }
      />

      <Notice tone="success">{saved}</Notice>
      <Notice tone="error">{problem}</Notice>
      {invited ? <InvitationLink {...invited} /> : null}
      {details && !details.rolesReady ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]"
        >
          No Organization Head has been named yet, so roles cannot be changed. The person who runs the server names the
          first one.
        </p>
      ) : null}

      <ReadSection
        read={organization}
        label="organization"
        placeholder={<SkeletonCards label="organization" cards={1} lines={2} className="" />}
        placeholderClassName="min-h-24"
      >
        {(data) => (
          <OrganizationCard
            organization={data}
            editing={mode.on}
            onRules={() => setOpen({ form: "rules" })}
            onSaved={onSaved}
          />
        )}
      </ReadSection>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>People and roles</CardTitle>
          {mode.on && isHead ? (
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpen({ form: "handOver" })}>
              Hand over the Head role
            </Button>
          ) : null}
        </div>
        <FilterBar
          active={filtered}
          onClear={() => {
            setSearch("");
            setFilter(NO_FILTER);
          }}
        >
          <SearchField
            label="Search people by name or email"
            value={search}
            onChange={setSearch}
            placeholder="Search name or email…"
          />
          <FilterSelect label="Role" value={filter.role} onChange={(role) => setFilter({ ...filter, role })}>
            <option value="">All</option>
            {accessRoles.map((role) => (
              <option key={role.key} value={role.key}>
                {role.name}
              </option>
            ))}
          </FilterSelect>
          {details && details.branches.length > 1 ? (
            <FilterSelect
              label="Branch"
              value={filter.branchId}
              onChange={(branchId) => setFilter({ ...filter, branchId })}
            >
              <option value="">All</option>
              {details.branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </FilterSelect>
          ) : null}
          <FilterSelect
            label="Review"
            value={filter.review}
            onChange={(review) => setFilter({ ...filter, review: review === "due" ? "due" : "" })}
          >
            <option value="">All</option>
            <option value="due">Due for a review</option>
          </FilterSelect>
        </FilterBar>
        <ReadSection read={assignments} label="roles" rows={4} placeholderClassName="min-h-40">
          {() =>
            assignments.items.length === 0 ? (
              <NoMatches
                what="people"
                active={filtered}
                onClear={() => {
                  setSearch("");
                  setFilter(NO_FILTER);
                }}
              />
            ) : (
              <>
                <AssignmentTable
                  items={assignments.items}
                  editing={mode.on}
                  onPermissions={(assignment) => setOpen({ form: "permissions", assignment })}
                  onLastDay={(assignment) => setOpen({ form: "lastDay", assignment })}
                  onConfirm={(assignment) => void keep(assignment)}
                  onEnd={(assignment) => setOpen({ form: "end", assignment })}
                />
                <LoadMore read={assignments} label="Load more people" />
              </>
            )
          }
        </ReadSection>
      </Card>

      <InvitationList read={invitations} onWithdrawn={onSaved} />

      {details && (open.form === "give" || open.form === "handOver") ? (
        <GiveRoleForm
          organization={details}
          handOver={open.form === "handOver"}
          onClose={close}
          onSaved={async (message) => {
            const handedOver = open.form === "handOver";
            await onSaved(message);
            // The menus and this page follow what the person may still do.
            if (handedOver) await refreshSession();
          }}
        />
      ) : null}
      {details && open.form === "invite" ? (
        <InviteForm
          organization={details}
          onClose={close}
          onWaiting={onSaved}
          onInvited={async (invitation, token, emailed) => {
            await onSaved(`Created the invitation for ${invitation.displayName}.`);
            setInvited({ name: invitation.displayName, email: invitation.email, token, emailed });
          }}
        />
      ) : null}
      {details && open.form === "rules" ? (
        <SafetyRulesForm organization={details} onClose={close} onSaved={onSaved} />
      ) : null}
      {open.form === "lastDay" ? <LastDayForm assignment={open.assignment} onClose={close} onSaved={onSaved} /> : null}
      {open.form === "permissions" ? (
        <PermissionsForm assignment={open.assignment} onClose={close} onSaved={onSaved} />
      ) : null}
      {open.form === "end" ? (
        <ConfirmedForm
          idPrefix="end-role"
          title={`End ${open.assignment.displayName}'s role`}
          description={`They stop being ${open.assignment.roleName} in ${open.assignment.branchName ?? "the whole organization"} from their next click. What they recorded stays.`}
          submitLabel="End the role"
          danger
          onClose={close}
          onSubmit={async (stepUp) => {
            await endRole(apiFetch, open.assignment, stepUp);
            await onSaved(`${open.assignment.displayName} no longer has the ${open.assignment.roleName} role.`);
          }}
        />
      ) : null}
    </div>
  );
}

export default function RolesScreen() {
  return (
    <DemoData>
      <RolesView />
    </DemoData>
  );
}
