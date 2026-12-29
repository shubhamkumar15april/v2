"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { useDemoStore } from "@/demo/demo-store";
import { markAttendance } from "@/demo/demo-desk";
import { BookedCard, isSeat } from "./booked-card";
import { ClassDeliveryCard } from "./shared";
import { formatDateTime } from "@/shared/lib/format";
import { Toast } from "@/shared/ui/toast";
import { Notice } from "@/shared/ui/notice";

export function DemoClassDetailView({ id }: { id: string }) {
  const { state, apply, updateClassDelivery, assignClassTrainer, bookClass, cancelBooking, cancelClass } =
    useDemoStore();
  const can = useCan();
  const isDesk = can("classes.manage");
  const canBook = can("bookings.manage");
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const editMode = useEditMode();

  const cls = state.classes.find((c) => c.id === id);
  if (!cls) {
    return (
      <div>
        <PageHeader title="Class not found" backHref="/classes" />
      </div>
    );
  }

  const trainer = state.trainers.find((t) => t.id === cls.trainerId);
  const classBookings = state.bookings.filter((b) => b.classId === cls.id);
  const booked = classBookings.flatMap((b) => {
    const m = state.members.find((mem) => mem.id === b.memberId);
    return isSeat(b.status)
      ? [{ id: b.id, name: m ? `${m.firstName} ${m.lastName}` : b.memberId, status: b.status }]
      : [];
  });
  const waitlisted = classBookings
    .filter((b) => b.status === "waitlisted")
    .sort((a, b) => (a.waitlistSeq ?? 0) - (b.waitlistSeq ?? 0));
  const skipped = classBookings.filter((b) => b.status === "skipped");

  return (
    <div className="space-y-6">
      <PageHeader
        title={cls.name}
        subtitle={`Trainer: ${trainer?.name ?? "Unassigned"} · ${formatDateTime(cls.startsAt, state.branch.timeZone)} · Capacity ${booked.length}/${cls.capacity}`}
        backHref="/classes"
        status={
          <StatusBadge
            tone={cls.status === "cancelled" ? "danger" : "scheduled"}
            label={cls.status === "cancelled" ? "Cancelled" : "Scheduled"}
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isDesk && cls.status === "scheduled" ? <EditModeSwitch mode={editMode} /> : null}
            {isDesk && cls.status === "scheduled" && editMode.on ? (
              <Button type="button" variant="dangerOutline" onClick={() => setCancelConfirmOpen(true)}>
                Cancel class
              </Button>
            ) : null}
          </div>
        }
      />

      <Notice tone="error">{problem}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      <div className="grid grid-cols-1 items-start gap-6 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] @7xl:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]">
        <div className="space-y-6">
          {canBook && cls.status === "scheduled" ? (
            <Card>
              <CardTitle>Book member (staff only)</CardTitle>
              <div className="mt-3 flex flex-wrap gap-2">
                <select
                  aria-label="Member to book"
                  value={selectedMemberId}
                  onChange={(e) => setSelectedMemberId(e.target.value)}
                  className="field min-w-0 flex-1"
                >
                  <option value="">Select member...</option>
                  {state.members
                    .filter((m) => m.status === "active")
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.firstName} {m.lastName} ({m.memberCode})
                      </option>
                    ))}
                </select>
                <Button
                  type="button"
                  onClick={() => {
                    if (!selectedMemberId) return;
                    const res = bookClass(cls.id, selectedMemberId);
                    const booked = res.ok ? res.data : undefined;
                    setProblem(booked ? null : (res.error ?? "Booking failed."));
                    setFeedback(
                      booked
                        ? `Booking status: ${booked.status}${booked.waitlistSeq ? ` (#${booked.waitlistSeq})` : ""}`
                        : null,
                    );
                  }}
                >
                  Book seat
                </Button>
              </div>
            </Card>
          ) : null}
          <BookedCard
            seats={booked}
            startsAt={cls.startsAt}
            canEdit={canBook && cls.status === "scheduled"}
            onCancel={(bookingId) => {
              cancelBooking(bookingId);
              setProblem(null);
              setFeedback("Booking cancelled; FIFO waitlist evaluated.");
            }}
            onMark={(marks) => {
              const res = apply((s) => markAttendance(s, cls.id, marks));
              setFeedback(null);
              setProblem(res.ok ? null : (res.error ?? "Attendance was not saved."));
            }}
          />
        </div>
        <div className="@container space-y-6">
          <ClassDeliveryCard
            key={editMode.on ? "edit" : "read"}
            mode={editMode}
            deliveryMode={cls.deliveryMode ?? "in_person"}
            meetingUrl={cls.meetingUrl ?? null}
            location={cls.location ?? null}
            trainer={{ id: cls.trainerId, name: trainer?.name, options: state.trainers }}
            scheduled={isDesk && cls.status === "scheduled"}
            onSave={
              isDesk
                ? (next) => {
                    if (next.trainerId !== undefined) {
                      const assigned = assignClassTrainer(cls.id, next.trainerId || null);
                      if (!assigned.ok) return assigned.error ?? "The trainer was not saved.";
                    }
                    const res = updateClassDelivery({
                      classId: cls.id,
                      deliveryMode: next.deliveryMode,
                      meetingUrl: next.meetingUrl,
                      location: next.location,
                    });
                    if (!res.ok) return res.error ?? "Failed to update the class.";
                    setFeedback("Class updated.");
                    return null;
                  }
                : undefined
            }
          />
          <Card>
            <CardTitle>Waitlist ({waitlisted.length})</CardTitle>
            {waitlisted.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--color-text-secondary)]">Nobody is waiting.</p>
            ) : null}
            <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
              {waitlisted.map((b) => {
                const m = state.members.find((mem) => mem.id === b.memberId);
                return (
                  <li key={b.id} className="flex items-center justify-between py-2.5">
                    <span>
                      #{b.waitlistSeq} · {m ? `${m.firstName} ${m.lastName}` : b.memberId}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>

          {skipped.length > 0 ? (
            <Card>
              <CardTitle>Skipped log ({skipped.length})</CardTitle>
              <ul className="mt-3 space-y-2 text-sm">
                {skipped.map((b) => {
                  const m = state.members.find((mem) => mem.id === b.memberId);
                  return (
                    <li key={b.id} className="rounded bg-[var(--color-bg-subtle)] p-2">
                      <strong>{m ? `${m.firstName} ${m.lastName}` : b.memberId}</strong>: {b.skipReason}
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="Cancel class"
        description={`Cancel '${cls.name}' and all ${booked.length + waitlisted.length} active/waitlisted bookings?`}
        consequence="All booked and waitlisted seats will be marked cancelled."
        confirmLabel="Cancel class"
        onConfirm={() => {
          cancelClass(cls.id);
          setCancelConfirmOpen(false);
          setFeedback("Class and all linked bookings cancelled.");
        }}
      />
    </div>
  );
}
