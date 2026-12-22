"use client";

import React, { useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { useDemoStore } from "@/demo/demo-store";
import { ClassDeliveryCard } from "./shared";
import { formatDateTime } from "@/shared/lib/format";

export function DemoClassDetailView({ id }: { id: string }) {
  const { state, updateClassDelivery, bookClass, cancelBooking, cancelClass } = useDemoStore();
  const isDesk = state.activeRole === "owner" || state.activeRole === "manager" || state.activeRole === "reception";
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);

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
  const booked = classBookings.filter((b) => b.status === "booked");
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

        actions={
          <div className="flex items-center gap-2">
            <StatusBadge
              tone={cls.status === "cancelled" ? "danger" : "scheduled"}
              label={cls.status === "cancelled" ? "Cancelled" : "Scheduled"}
            />
            {isDesk && cls.status === "scheduled" ? (
              <Button type="button" variant="danger" onClick={() => setCancelConfirmOpen(true)}>
                Cancel class
              </Button>
            ) : null}
          </div>
        }
      />

      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm"
        >
          {feedback}
        </p>
      ) : null}

      <ClassDeliveryCard
        deliveryMode={cls.deliveryMode ?? "in_person"}
        meetingUrl={cls.meetingUrl ?? null}
        location={cls.location ?? null}
        scheduled={isDesk && cls.status === "scheduled"}
        onSave={
          isDesk
            ? (next) => {
                const res = updateClassDelivery({
                  classId: cls.id,
                  deliveryMode: next.deliveryMode,
                  meetingUrl: next.meetingUrl,
                  location: next.location,
                });
                if (!res.ok) return res.error ?? "Failed to update class format.";
                setFeedback("Class format and meeting link updated.");
                return null;
              }
            : undefined
        }
      />

      {isDesk && cls.status === "scheduled" ? (
        <Card>
          <CardTitle>Book member (staff only)</CardTitle>
          <div className="mt-3 flex flex-wrap gap-2">
            <select
              aria-label="Member to book"
              value={selectedMemberId}
              onChange={(e) => setSelectedMemberId(e.target.value)}
              className="min-h-11 min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm text-[var(--color-text-primary)]"
            >
              <option value="">Select member...</option>
              {state.members
                .filter((m) => m.status !== "anonymized")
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
                setFeedback(
                  res.ok && res.data
                    ? `Booking status: ${res.data.status}${res.data.waitlistSeq ? ` (#${res.data.waitlistSeq})` : ""}`
                    : (res.error ?? "Booking failed."),
                );
              }}
            >
              Book seat
            </Button>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle>Booked ({booked.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {booked.map((b) => {
              const m = state.members.find((mem) => mem.id === b.memberId);
              return (
                <li key={b.id} className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
                  <span>{m ? `${m.firstName} ${m.lastName}` : b.memberId}</span>
                  {isDesk ? (
                    <button
                      type="button"
                      onClick={() => {
                        cancelBooking(b.id);
                        setFeedback("Booking cancelled; FIFO waitlist evaluated.");
                      }}
                      className="text-xs font-medium text-[var(--color-danger-text)] hover:underline"
                    >
                      Cancel
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>

        <Card>
          <CardTitle>FIFO Waitlist ({waitlisted.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {waitlisted.map((b) => {
              const m = state.members.find((mem) => mem.id === b.memberId);
              return (
                <li key={b.id} className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
                  <span>
                    #{b.waitlistSeq} · {m ? `${m.firstName} ${m.lastName}` : b.memberId}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>

        <Card>
          <CardTitle>Skipped log ({skipped.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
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
