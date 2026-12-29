"use client";

import { useCan } from "@/shared/auth/access";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/shared/layout/page-header";
import { Avatar } from "@/shared/ui/avatar";
import { Card } from "@/shared/ui/card";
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
import { formatStatus } from "@/shared/lib/format";
import { Notice } from "@/shared/ui/notice";
import { FormSheet } from "@/shared/ui/form-sheet";
import { EmptyState } from "@/shared/ui/empty-state";
import { Plus, Users } from "lucide-react";
import { ListFooter, useShownRows } from "@/shared/ui/list-footer";
import { Toast } from "@/shared/ui/toast";
import { SkeletonCards } from "@/shared/ui/skeleton";

const NO_TRAINERS: Trainer[] = [];

function ServerTrainersView() {
  const { authenticated, apiFetch } = useSession();
  const can = useCan();
  const { getSectionView } = useCustomization();
  const trView = getSectionView("trainers");
  const [trainers, setTrainers] = useState<Trainer[] | null>(null);
  const [name, setName] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [adding, setAdding] = useState(false);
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
      setAdding(false);
      setFeedback("Trainer created.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create trainer.");
    } finally {
      setSubmitting(false);
    }
  };

  const shown = useShownRows(trainers ?? NO_TRAINERS, trView.pageSize);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trainers"
        subtitle="Trainer directory, availability, and assigned members"
        actions={
          <>
            <ViewCustomizer
              sectionKey="trainers"
              title="Trainers"
              columns={[
                { id: "specialty", label: "Specialty" },
                { id: "status", label: "Status badge" },
                { id: "email", label: "Email" },
              ]}
            />
            {can("trainers.manage") ? (
              <Button
                type="button"
                onClick={() => {
                  setError(null);
                  setAdding(true);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add trainer
              </Button>
            ) : null}
          </>
        }
      />

      <Notice tone="error">{adding ? null : error}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      {trainers === null ? (
        error ? null : (
          <SkeletonCards
            label="trainers"
            lines={2}
            className="grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))]"
          />
        )
      ) : trainers.length === 0 ? (
        <EmptyState icon={Users} title="No trainers registered yet." />
      ) : (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">
            {shown.rows.map((tr) => (
              <Card key={tr.id} className={cn(trView.density === "compact" ? "space-y-1 p-4" : "space-y-2")}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={tr.name} className="h-10 w-10" />
                    <div className="min-w-0">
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
                  </div>
                  {!trView.hiddenColumns.includes("status") ? (
                    <StatusBadge tone={tr.status === "active" ? "active" : "neutral"} label={formatStatus(tr.status)} />
                  ) : null}
                </div>
                {!trView.hiddenColumns.includes("email") ? (
                  <p className="text-xs text-[var(--color-text-secondary)]">{tr.email ?? "No email"}</p>
                ) : null}
              </Card>
            ))}
          </div>
          {shown.footer.hasMore ? <ListFooter {...shown.footer} label="Show more trainers" /> : null}
        </>
      )}

      <FormSheet open={adding} onOpenChange={setAdding} title="Add trainer" error={error}>
        <form onSubmit={handleCreate} className="space-y-4">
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
              className="field w-full"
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
              className="field w-full"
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
              className="field w-full"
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
              className="field w-full"
            />
          </div>
          <div>
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? "Adding…" : "Add trainer"}
            </Button>
          </div>
        </form>
      </FormSheet>
    </div>
  );
}

function DemoTrainersView() {
  const { state } = useDemoStore();
  const { getSectionView } = useCustomization();
  const trView = getSectionView("trainers");

  const shown = useShownRows(state.trainers, trView.pageSize);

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
        <EmptyState icon={Users} title="No trainers registered yet." />
      ) : (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">
            {shown.rows.map((tr) => {
              const assignedCount = state.trainerAssignments.filter(
                (a) => a.trainerId === tr.id && a.assignedTo === null,
              ).length;
              return (
                <Card key={tr.id} className={cn(trView.density === "compact" ? "space-y-1 p-4" : "space-y-2")}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={tr.name} className="h-10 w-10" />
                      <div className="min-w-0">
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
                    </div>
                    {!trView.hiddenColumns.includes("status") ? (
                      <StatusBadge
                        tone={tr.status === "active" ? "active" : "neutral"}
                        label={formatStatus(tr.status)}
                      />
                    ) : null}
                  </div>
                  {!trView.hiddenColumns.includes("email") ? (
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {tr.email} · {assignedCount} {assignedCount === 1 ? "assigned member" : "assigned members"}
                    </p>
                  ) : null}
                </Card>
              );
            })}
          </div>
          {shown.footer.hasMore ? <ListFooter {...shown.footer} label="Show more trainers" /> : null}
        </>
      )}
    </div>
  );
}

export default function TrainersScreen() {
  return isDemoMode() ? <DemoTrainersView /> : <ServerTrainersView />;
}
