"use client";

import React, { useEffect, useState } from "react";
import { WithQueryId } from "@/shared/routing/query-id";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { listClasses, type ClassSummary } from "@/modules/classes";
import { listMembers } from "@/modules/members";
import { getTrainer, listTrainerAvailability, type TrainerAvailability, type TrainerDetail } from "../api/trainers";
import { formatDateTime } from "@/shared/lib/format";

interface ServerMemberOpt {
  id: string;
  memberCode: string;
  displayName: string;
}

type ServerClassOpt = Pick<ClassSummary, "id" | "name" | "startsAt">;

function ServerTrainerDetailView({ id }: { id: string }) {
  const { authenticated, apiFetch } = useSession();
  const [trainer, setTrainer] = useState<TrainerDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [availability, setAvailability] = useState<TrainerAvailability[]>([]);
  const [assignedMembers, setAssignedMembers] = useState<ServerMemberOpt[]>([]);
  const [classes, setClasses] = useState<ServerClassOpt[]>([]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    Promise.all([
      getTrainer(apiFetch, id),
      listTrainerAvailability(apiFetch, id),
      listMembers(apiFetch, { trainerId: id, limit: 50 })
        .then((page) => page.items as ServerMemberOpt[])
        .catch(() => [] as ServerMemberOpt[]),
      listClasses(apiFetch, { trainerId: id }),
    ])
      .then(([tr, av, mem, cls]) => {
        if (!active) return;
        setTrainer(tr);
        setAvailability(av);
        setAssignedMembers(mem);
        setClasses(cls.items);
        setLoadError(null);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load trainer details.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (!trainer) {
    return (
      <div className="space-y-4">
        <PageHeader title="Trainer" backHref="/trainers" />
        {loadError ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
          >
            {loadError}
          </p>
        ) : (
          <Card>
            <p className="text-sm text-[var(--color-text-secondary)]">Loading trainer details...</p>
          </Card>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={trainer.name}
        subtitle={`${trainer.specialty} · ${trainer.email ?? "No email"} · ${trainer.phone ?? "No phone"}`}
        backHref="/trainers"
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle>Availability windows</CardTitle>
          {availability.length === 0 ? (
            <p className="mt-2 text-xs text-[var(--color-text-secondary)]">
              No recurring availability slots published.
            </p>
          ) : (
            <ul className="mt-3 space-y-2 text-xs">
              {availability.map((av) => (
                <li key={av.id} className="tabular-nums rounded bg-[var(--color-bg-subtle)] p-2">
                  {formatDateTime(av.startsAt)} → {formatDateTime(av.endsAt)}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Assigned members ({assignedMembers.length})</CardTitle>
          {assignedMembers.length === 0 ? (
            <p className="mt-2 text-xs text-[var(--color-text-secondary)]">No members currently assigned.</p>
          ) : (
            <ul className="mt-3 space-y-2 text-sm">
              {assignedMembers.map((m) => (
                <li key={m.id}>
                  <Link href={`/members/view?id=${m.id}`} className="text-[var(--color-accent-text)] hover:underline">
                    {m.displayName} ({m.memberCode})
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Scheduled classes ({classes.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {classes.map((c) => (
              <li key={c.id}>
                <Link href={`/classes/view?id=${c.id}`} className="text-[var(--color-accent)] hover:underline">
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

function DemoTrainerDetailView({ id }: { id: string }) {
  const { state } = useDemoStore();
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
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle>Availability windows</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {trainer.availability.map((av) => (
              <li key={av.id} className="tabular-nums rounded bg-[var(--color-bg-subtle)] p-2">
                {formatDateTime(av.startsAt)} → {formatDateTime(av.endsAt)}
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardTitle>Assigned members ({assigned.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {assigned.map((m) =>
              m ? (
                <li key={m.id}>
                  <Link href={`/members/view?id=${m.id}`} className="text-[var(--color-accent)] hover:underline">
                    {m.firstName} {m.lastName} ({m.memberCode})
                  </Link>
                </li>
              ) : null,
            )}
          </ul>
        </Card>

        <Card>
          <CardTitle>Scheduled classes ({classes.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {classes.map((c) => (
              <li key={c.id}>
                <Link href={`/classes/view?id=${c.id}`} className="text-[var(--color-accent)] hover:underline">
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
