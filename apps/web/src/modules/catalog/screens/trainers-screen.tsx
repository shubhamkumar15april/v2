"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { useCustomization } from "@/shared/customization/preferences";
import { cn } from "@/shared/lib/utils";
import { createTrainer, listTrainers, type Trainer } from "../api/trainers";
import { RequiredMark } from "@/shared/ui/required-mark";

function ServerTrainersView() {
  const { user, authenticated, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const trView = getSectionView("trainers");
  const [trainers, setTrainers] = useState<Trainer[]>([]);
  const [name, setName] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTrainers(await listTrainers(apiFetch));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load trainers.");
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void listTrainers(apiFetch)
      .then((items) => {
        if (!active) return;
        setTrainers(items);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load trainers.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      await createTrainer(apiFetch, {
        name: name.trim(),
        specialty: specialty.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
      });
      setName("");
      setSpecialty("");
      setEmail("");
      setPhone("");
      setFeedback("Trainer created.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create trainer.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trainers"
        subtitle="Trainer directory, availability, and assigned members"
        actions={
          <ViewCustomizer
            sectionKey="trainers"
            title="Trainers"
            columns={[
              { id: "specialty", label: "Specialty" },
              { id: "status", label: "Status badge" },
              { id: "email", label: "Email" },
            ]}
          />
        }
      />

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]"
        >
          {feedback}
        </p>
      ) : null}

      {trainers.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No trainers registered yet.</p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {trainers.slice(0, trView.pageSize).map((tr) => (
            <Card key={tr.id} className={cn(trView.density === "compact" ? "space-y-1 p-3.5" : "space-y-2")}>
              <div className="flex items-start justify-between">
                <div>
                  <Link
                    href={`/trainers/view?id=${tr.id}`}
                    className="text-base font-semibold text-[var(--color-accent-text)] hover:underline"
                  >
                    {tr.name}
                  </Link>
                  {!trView.hiddenColumns.includes("specialty") ? (
                    <p className="text-xs text-[var(--color-text-secondary)]">{tr.specialty}</p>
                  ) : null}
                </div>
                {!trView.hiddenColumns.includes("status") ? (
                  <StatusBadge tone={tr.status === "active" ? "active" : "neutral"} label={tr.status} />
                ) : null}
              </div>
              {!trView.hiddenColumns.includes("email") ? (
                <p className="text-xs text-[var(--color-text-secondary)]">{tr.email ?? "No email"}</p>
              ) : null}
            </Card>
          ))}
        </div>
      )}

      {user?.role === "owner" || user?.role === "manager" ? (
        <Card>
          <CardTitle>Add trainer</CardTitle>
          <form onSubmit={handleCreate} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label htmlFor="tr-name" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Name
                <RequiredMark />
              </label>
              <input
                id="tr-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Arjun Rao"
                className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="tr-spec" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Specialty
                <RequiredMark />
              </label>
              <input
                id="tr-spec"
                required
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                placeholder="Strength & conditioning"
                className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="tr-phone" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Phone
              </label>
              <input
                id="tr-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919000000011"
                className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="tr-email" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
                Email
              </label>
              <input
                id="tr-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="trainer@example.com"
                className="min-h-11 w-full rounded border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? "Adding…" : "Add trainer"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}
    </div>
  );
}

function DemoTrainersView() {
  const { state } = useDemoStore();
  const { getSectionView } = useCustomization();
  const trView = getSectionView("trainers");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trainers"
        subtitle="Trainer directory, availability, and assigned members"
        actions={
          <ViewCustomizer
            sectionKey="trainers"
            title="Trainers"
            columns={[
              { id: "specialty", label: "Specialty" },
              { id: "status", label: "Status badge" },
              { id: "email", label: "Email & member count" },
            ]}
          />
        }
      />
      {state.trainers.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No trainers registered yet.</p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {state.trainers.slice(0, trView.pageSize).map((tr) => {
            const assignedCount = state.trainerAssignments.filter(
              (a) => a.trainerId === tr.id && a.assignedTo === null,
            ).length;
            return (
              <Card key={tr.id} className={cn(trView.density === "compact" ? "space-y-1 p-3.5" : "space-y-2")}>
                <div className="flex items-start justify-between">
                  <div>
                    <Link
                      href={`/trainers/view?id=${tr.id}`}
                      className="text-base font-semibold text-[var(--color-accent-text)] hover:underline"
                    >
                      {tr.name}
                    </Link>
                    {!trView.hiddenColumns.includes("specialty") ? (
                      <p className="text-xs text-[var(--color-text-secondary)]">{tr.specialty}</p>
                    ) : null}
                  </div>
                  {!trView.hiddenColumns.includes("status") ? (
                    <StatusBadge tone={tr.status === "active" ? "active" : "neutral"} label={tr.status} />
                  ) : null}
                </div>
                {!trView.hiddenColumns.includes("email") ? (
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    {tr.email} · {assignedCount} assigned member(s)
                  </p>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function TrainersScreen() {
  return isDemoMode() ? <DemoTrainersView /> : <ServerTrainersView />;
}
