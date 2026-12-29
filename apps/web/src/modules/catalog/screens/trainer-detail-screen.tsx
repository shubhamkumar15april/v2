"use client";

import { useCan } from "@/shared/auth/access";
import React from "react";
import { WithQueryId } from "@/shared/routing/query-id";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { EditableArea, EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { RecordFieldsForm, type RecordField } from "@/shared/ui/record-fields-form";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { updateTrainer as updateDemoTrainer } from "@/demo/demo-desk";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { useApiPages, useApiRead } from "@/shared/api/use-api-read";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { listClasses } from "@/modules/classes";
import { listMembers } from "@/modules/members";
import { useScreenRead } from "@/shared/api/use-screen-read";
import { getTrainer, trainerWorkspaceUrl, updateTrainer, type TrainerWorkspace } from "../api/trainers";
import { formatDateTime } from "@/shared/lib/format";
import { SkeletonCards } from "@/shared/ui/skeleton";

/** " (12)", or " (50+)" while more can be loaded; nothing until the first page is in. */
const countLabel = (read: { data: unknown; items: unknown[]; hasMore: boolean }) =>
  read.data === null ? "" : ` (${read.items.length}${read.hasMore ? "+" : ""})`;

type TrainerField = "name" | "specialty" | "phone" | "email";

function trainerFields(trainer: Record<TrainerField, string | null>): RecordField<TrainerField>[] {
  return [
    { key: "name", label: "Name", value: trainer.name, required: true, maxLength: 200 },
    { key: "specialty", label: "Specialty", value: trainer.specialty, maxLength: 200 },
    { key: "phone", label: "Mobile number", value: trainer.phone, type: "tel", maxLength: 40 },
    { key: "email", label: "Email", value: trainer.email, type: "email", maxLength: 320 },
  ];
}

function ServerTrainerDetailView({ id }: { id: string }) {
  const { apiFetch } = useSession();
  const can = useCan();
  const editMode = useEditMode();
  // The profile decides whether the page exists; the two lists load and fail on their own.
  const screen = useScreenRead<TrainerWorkspace>(trainerWorkspaceUrl(id), "trainer");
  const profile = useApiRead(
    `trainer/${id}`,
    screen.feed("trainer", (api) => getTrainer(api, id), { main: true }),
    "Failed to load trainer details.",
  );
  const members = useApiPages(
    `trainer/${id}/members`,
    screen.pages("members", (api, cursor) => listMembers(api, { trainerId: id, limit: 50, cursor })),
    "Could not load assigned members.",
  );
  const classes = useApiPages(
    `trainer/${id}/classes`,
    screen.pages("classes", (api, cursor) => listClasses(api, { trainerId: id, cursor })),
    "Could not load scheduled classes.",
  );
  const trainer = profile.data;

  if (!trainer) {
    return (
      <div className="space-y-6">
        <PageHeader title="Trainer" backHref="/trainers" />
        <ReadSection
          read={profile}
          label="trainer details"
          placeholder={<SkeletonCards label="trainer details" className="@3xl:grid-cols-3" />}
        >
          {() => null}
        </ReadSection>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={trainer.name}
        subtitle={`${trainer.specialty} · ${trainer.email ?? "No email"} · ${trainer.phone ?? "No phone"}`}
        backHref="/trainers"
        actions={can("trainers.manage") ? <EditModeSwitch mode={editMode} /> : null}
      />

      <EditableArea mode={editMode}>
        <Card>
          <CardTitle className="mb-3">Edit trainer</CardTitle>
          <RecordFieldsForm
            name={`Edit ${trainer.name}`}
            className="grid gap-3 @xl:grid-cols-2"
            fields={trainerFields(trainer)}
            onSave={async (values) => {
              try {
                await updateTrainer(apiFetch, trainer, values);
              } catch (err) {
                return err instanceof ApiProblemError ? err.message : "The trainer was not saved.";
              }
              editMode.finish();
              await profile.reload();
              return null;
            }}
          />
        </Card>
      </EditableArea>

      <div className="grid items-start gap-6 @3xl:grid-cols-3">
        <Card>
          <CardTitle>Availability windows</CardTitle>
          {trainer.availability.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
              No recurring availability slots published.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
              {trainer.availability.map((av) => (
                <li key={av.id} className="py-2.5 tabular-nums">
                  {formatDateTime(av.startsAt)} → {formatDateTime(av.endsAt)}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Assigned members{countLabel(members)}</CardTitle>
          <ReadSection read={members} label="assigned members" rows={4}>
            {({ items }) =>
              items.length === 0 ? (
                <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No members currently assigned.</p>
              ) : (
                <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
                  {items.map((m) => (
                    <li key={m.id} className="py-2.5">
                      <Link
                        href={`/members/view?id=${m.id}`}
                        className="text-[var(--color-accent-text)] hover:underline"
                      >
                        {m.displayName} ({m.memberCode})
                      </Link>
                    </li>
                  ))}
                </ul>
              )
            }
          </ReadSection>
          <LoadMore read={members} label="Load more members" className="mt-3" />
        </Card>

        <Card>
          <CardTitle>Scheduled classes{countLabel(classes)}</CardTitle>
          <ReadSection read={classes} label="scheduled classes" rows={3}>
            {({ items }) =>
              items.length === 0 ? (
                <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No classes scheduled.</p>
              ) : (
                <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
                  {items.map((c) => (
                    <li key={c.id} className="py-2.5">
                      <Link
                        href={`/classes/view?id=${c.id}`}
                        className="text-[var(--color-accent-text)] hover:underline"
                      >
                        {c.name}
                      </Link>
                      <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                        {formatDateTime(c.startsAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              )
            }
          </ReadSection>
          <LoadMore read={classes} label="Load more classes" className="mt-3" />
        </Card>
      </div>
    </div>
  );
}

function DemoTrainerDetailView({ id }: { id: string }) {
  const { state, apply } = useDemoStore();
  const can = useCan();
  const editMode = useEditMode();
  const trainer = state.trainers.find((t) => t.id === id);

  if (!trainer) {
    return <PageHeader title="Trainer not found" backHref="/trainers" />;
  }

  const assigned = state.trainerAssignments
    .filter((a) => a.trainerId === trainer.id && a.assignedTo === null)
    .map((a) => state.members.find((m) => m.id === a.memberId))
    .filter(Boolean);

  const classes = state.classes.filter((c) => c.trainerId === trainer.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title={trainer.name}
        subtitle={`${trainer.specialty} · ${trainer.email} · ${trainer.phone}`}
        backHref="/trainers"
        actions={can("trainers.manage") ? <EditModeSwitch mode={editMode} /> : null}
      />

      <EditableArea mode={editMode}>
        <Card>
          <CardTitle className="mb-3">Edit trainer</CardTitle>
          <RecordFieldsForm
            name={`Edit ${trainer.name}`}
            className="grid gap-3 @xl:grid-cols-2"
            fields={trainerFields(trainer)}
            onSave={async (values) => {
              const result = apply((current) => updateDemoTrainer(current, trainer.id, values));
              if (!result.ok) return result.error ?? "The trainer was not saved.";
              editMode.finish();
              return null;
            }}
          />
        </Card>
      </EditableArea>

      <div className="grid items-start gap-6 @3xl:grid-cols-3">
        <Card>
          <CardTitle>Availability windows</CardTitle>
          <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
            {trainer.availability.map((av) => (
              <li key={av.id} className="py-2.5 tabular-nums">
                {formatDateTime(av.startsAt)} → {formatDateTime(av.endsAt)}
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardTitle>Assigned members ({assigned.length})</CardTitle>
          {assigned.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No members currently assigned.</p>
          ) : null}
          <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
            {assigned.map((m) =>
              m ? (
                <li key={m.id} className="py-2.5">
                  <Link href={`/members/view?id=${m.id}`} className="text-[var(--color-accent-text)] hover:underline">
                    {m.firstName} {m.lastName} ({m.memberCode})
                  </Link>
                </li>
              ) : null,
            )}
          </ul>
        </Card>

        <Card>
          <CardTitle>Scheduled classes ({classes.length})</CardTitle>
          {classes.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No classes scheduled.</p>
          ) : null}
          <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
            {classes.map((c) => (
              <li key={c.id} className="py-2.5">
                <Link href={`/classes/view?id=${c.id}`} className="text-[var(--color-accent-text)] hover:underline">
                  {c.name}
                </Link>
                <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">{formatDateTime(c.startsAt)}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

export default function TrainerDetailScreen() {
  return (
    <WithQueryId>
      {(id) => (isDemoMode() ? <DemoTrainerDetailView id={id} /> : <ServerTrainerDetailView id={id} />)}
    </WithQueryId>
  );
}
