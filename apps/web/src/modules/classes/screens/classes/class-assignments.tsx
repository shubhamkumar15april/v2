"use client";

import React, { useState } from "react";
import Link from "next/link";
import { UserPlus, CalendarDays } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Notice } from "@/shared/ui/notice";
import { StatusBadge } from "@/shared/ui/status-badge";
import { SummaryCard } from "@/shared/ui/summary-card";
import { formatDate, formatTime } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { seatState } from "../../lib/class-week";
import { AssignMemberDialog } from "./assign-member-dialog";
import type { ClassDisplayItem } from "./shared";
import { NoMatches } from "@/shared/ui/empty-state";
import { FilterBar, FilterSelect } from "@/shared/ui/filter-bar";
import { Toast } from "@/shared/ui/toast";

export interface ClassAssignmentsProps {
  classes: ClassDisplayItem[];
  /** Null while they load, or when they could not be loaded. */
  trainers: readonly { id: string; name: string }[] | null;
  trainersError?: string | null;
  /** Saves the trainer (null for none); answers with what went wrong, or null. */
  onAssignTrainer: (cls: ClassDisplayItem, trainerId: string | null) => Promise<string | null>;
  /** Books a seat, or a place on the waitlist when the class is full. */
  onBookMember: (cls: ClassDisplayItem, memberId: string) => Promise<{ error: string } | { message: string }>;
  now?: number;
}

const ALL = "all";
const NONE = "none";

/** Assignments: the trainer of every class of the week, chosen in place, and a way to give a member a seat. */
export function ClassAssignments({
  classes,
  trainers,
  trainersError,
  onAssignTrainer,
  onBookMember,
  now: givenNow,
}: ClassAssignmentsProps) {
  const [filter, setFilter] = useState(ALL);
  const [saved, setSaved] = useState<string | null>(null);
  const [adding, setAdding] = useState<ClassDisplayItem | null>(null);
  const [openedAt] = useState(() => Date.now());
  const now = givenNow ?? openedAt;

  const held = classes.filter((cls) => cls.status !== "cancelled");
  const unassigned = held.filter((cls) => !cls.trainerId);
  const countOf = (trainerId: string) => held.filter((cls) => cls.trainerId === trainerId).length;
  const shown = held.filter((cls) => filter === ALL || (filter === NONE ? !cls.trainerId : cls.trainerId === filter));

  return (
    <div className="space-y-4">
      <div className="stat-strip grid-cols-2 @3xl:grid-cols-4">
        <SummaryCard label="Classes" value={held.length} hint="Cancelled ones left out" />
        <SummaryCard label="With a trainer" value={held.length - unassigned.length} />
        <SummaryCard
          label="Without a trainer"
          value={unassigned.length}
          tone={unassigned.length > 0 ? "warning" : "neutral"}
        />
        <SummaryCard
          label="Trainers teaching"
          value={new Set(held.flatMap((cls) => (cls.trainerId ? [cls.trainerId] : []))).size}
          hint={trainers ? `of ${trainers.length} in this branch` : undefined}
        />
      </div>

      <FilterBar>
        <FilterSelect label="Show" value={filter} neutral={ALL} onChange={setFilter}>
          <option value={ALL}>All classes ({held.length})</option>
          <option value={NONE}>Without a trainer ({unassigned.length})</option>
          {trainers && trainers.length > 0 ? (
            <optgroup label="Trainer">
              {trainers.map((trainer) => (
                <option key={trainer.id} value={trainer.id}>
                  {trainer.name} ({countOf(trainer.id)})
                </option>
              ))}
            </optgroup>
          ) : null}
        </FilterSelect>
      </FilterBar>

      {trainersError ? <Notice tone="error">{trainersError}</Notice> : null}
      <Toast onClose={() => setSaved(null)}>{saved}</Toast>

      {shown.length === 0 ? (
        <Card>
          <NoMatches
            what="classes"
            empty="No classes this week"
            active={filter !== ALL}
            onClear={() => setFilter(ALL)}
            icon={CalendarDays}
          />
        </Card>
      ) : (
        <ul
          aria-label="Class assignments"
          className="glass-panel divide-y divide-[var(--color-border)] rounded-2xl border border-[var(--color-border)]"
        >
          {shown.map((cls) => (
            <AssignmentRow
              // A saved change brings a new version, and with it a fresh row.
              key={`${cls.id}/${cls.version}/${cls.trainerId}`}
              cls={cls}
              ended={seatState(cls, now) === "ended"}
              trainers={trainers}
              onSave={async (trainerId) => {
                setSaved(null);
                const problem = await onAssignTrainer(cls, trainerId);
                if (!problem) {
                  const name = trainers?.find((t) => t.id === trainerId)?.name;
                  setSaved(name ? `${name} now teaches ${cls.name}.` : `${cls.name} has no trainer now.`);
                }
                return problem;
              }}
              onAddMember={() => {
                setSaved(null);
                setAdding(cls);
              }}
            />
          ))}
        </ul>
      )}

      {adding ? (
        <AssignMemberDialog
          cls={adding}
          onClose={() => setAdding(null)}
          onBook={async (memberId) => {
            const answer = await onBookMember(adding, memberId);
            if ("error" in answer) return answer.error;
            setSaved(answer.message);
            setAdding(null);
            return null;
          }}
        />
      ) : null}
    </div>
  );
}

function AssignmentRow({
  cls,
  ended,
  trainers,
  onSave,
  onAddMember,
}: {
  cls: ClassDisplayItem;
  ended: boolean;
  trainers: ClassAssignmentsProps["trainers"];
  onSave: (trainerId: string | null) => Promise<string | null>;
  onAddMember: () => void;
}) {
  const timeZone = useBranchTimeZone();
  const current = cls.trainerId ?? "";
  const [draft, setDraft] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectId = `trainer-${cls.id}`;
  const full = cls.bookedCount >= cls.capacity;

  return (
    <li className="grid items-center gap-x-4 gap-y-3 px-4 py-3 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)_auto]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/classes/view?id=${encodeURIComponent(cls.id)}`}
            className="font-semibold text-[var(--color-accent-text)] hover:underline"
          >
            {cls.name}
          </Link>
          {ended ? (
            <StatusBadge tone="neutral" label="Ended" />
          ) : cls.trainerId ? null : (
            <StatusBadge tone="warning" label="No trainer" />
          )}
        </div>
        <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] tabular-nums">
          {formatDate(cls.startsAt, timeZone)} · {formatTime(cls.startsAt, timeZone)}–{formatTime(cls.endsAt, timeZone)}{" "}
          · {cls.bookedCount}/{cls.capacity} booked{cls.waitlistCount > 0 ? ` · ${cls.waitlistCount} waiting` : ""}
        </p>
      </div>

      {ended ? (
        <p className="text-sm text-[var(--color-text-primary)]">{cls.trainerName}</p>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            const problem = await onSave(draft || null);
            // Without a problem the saved row takes this one's place.
            if (problem) setError(problem);
            setBusy(false);
          }}
          className="min-w-0"
        >
          <div className="flex items-center gap-2">
            <label htmlFor={selectId} className="sr-only">
              Trainer for {cls.name}, {formatDate(cls.startsAt, timeZone)} {formatTime(cls.startsAt, timeZone)}
            </label>
            <select
              id={selectId}
              value={draft}
              disabled={!trainers || busy}
              aria-describedby={error ? `${selectId}-error` : undefined}
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
              }}
              className="field w-full min-w-0"
            >
              <option value="">No trainer</option>
              {trainers?.some((t) => t.id === current) || !current ? null : (
                <option value={current}>{cls.trainerName}</option>
              )}
              {trainers?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            {draft !== current ? (
              <Button type="submit" loading={busy}>
                Save
              </Button>
            ) : null}
          </div>
          {error ? (
            <p id={`${selectId}-error`} role="alert" className="mt-1.5 text-xs text-[var(--color-danger-text)]">
              {error}
            </p>
          ) : null}
        </form>
      )}

      {ended ? (
        <span className="hidden @3xl:block" />
      ) : (
        <Button
          type="button"
          variant="secondary"
          onClick={onAddMember}
          aria-label={`${full ? "Add to waitlist" : "Add member"}: ${cls.name}`}
          className="@3xl:w-44"
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          <span>{full ? "Add to waitlist" : "Add member"}</span>
        </Button>
      )}
    </li>
  );
}
