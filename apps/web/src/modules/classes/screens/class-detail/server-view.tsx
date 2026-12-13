"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { MemberCombobox } from "@/modules/members";
import { type ClassDeliveryMode } from "../../lib/class-delivery";
import { ClassDeliveryCard } from "./shared";

interface ServerClassDetail {
  id: string;
  name: string;
  trainerId: string | null;
  startsAt: string;
  endsAt: string;
  capacity: number;
  status: string;
  deliveryMode: string;
  meetingUrl: string | null;
  location: string | null;
  version?: number;
}


interface ServerBookingRow {
  id: string;
  memberId: string;
  memberName?: string;
  status: string;
  waitlistSeq: number | null;
  skipReason: string | null;
}


export function ServerClassDetailView({ id }: { id: string }) {
  const { user, authenticated, apiFetch } = useSession();
  const isDesk = user?.role === "owner" || user?.role === "manager" || user?.role === "reception";
  const [cls, setCls] = useState<ServerClassDetail | null>(null);
  const [etag, setEtag] = useState<string | null>(null);
  const [bookings, setBookings] = useState<ServerBookingRow[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [c, b] = await Promise.all([
        apiFetch<ServerClassDetail>(`/api/v1/classes/${id}`),
        apiFetch<{ items: ServerBookingRow[] }>(`/api/v1/classes/${id}/bookings`),
      ]);
      setCls(c.data);
      setEtag(c.etag);
      setBookings(b.data.items);
    } catch {
      // ignore
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<ServerClassDetail>(`/api/v1/classes/${id}`),
      apiFetch<{ items: ServerBookingRow[] }>(`/api/v1/classes/${id}/bookings`),
    ])
      .then(([c, b]) => {
        if (!active) return;
        setCls(c.data);
        setEtag(c.etag);
        setBookings(b.data.items);
        setLoadError(null);
      })
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load class details.");
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (!cls) {
    return (
      <div className="space-y-4">
        <PageHeader title="Class details" backHref="/classes" backLabel="Classes" />
        {loadError ? (
          <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
            {loadError}
          </p>
        ) : (
          <Card>
            <p className="text-sm text-[var(--color-text-secondary)]">Loading class details...</p>
          </Card>
        )}
      </div>
    );
  }

  const booked = bookings.filter((b) => b.status === "booked");
  const waitlisted = bookings
    .filter((b) => b.status === "waitlisted")
    .sort((a, b) => (a.waitlistSeq ?? 0) - (b.waitlistSeq ?? 0));
  const skipped = bookings.filter((b) => b.status === "skipped");

  const handleBook = async () => {
    if (!selectedMemberId) return;
    setFeedback(null);
    try {
      const { data } = await apiFetch<{ status: string; waitlistPosition: number | null }>("/api/v1/bookings", {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: { classId: cls.id, memberId: selectedMemberId },
      });
      setFeedback(`Booking status: ${data.status}${data.waitlistPosition ? ` (#${data.waitlistPosition})` : ""}`);
      await refresh();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Booking failed.");
    }
  };

  const handleCancelBooking = async (bookingId: string) => {
    setFeedback(null);
    try {
      const { data } = await apiFetch<{ promotedBookingId: string | null }>(`/api/v1/bookings/${bookingId}/cancel`, {
        method: "POST",
      });
      setFeedback(
        data.promotedBookingId
          ? `Booking cancelled; waitlisted booking ${data.promotedBookingId} promoted.`
          : "Booking cancelled; FIFO waitlist evaluated.",
      );
      await refresh();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Failed to cancel booking.");
    }
  };

  const handleCancelClass = async () => {
    setCancelConfirmOpen(false);
    try {
      await apiFetch(`/api/v1/classes/${cls.id}/cancel`, { method: "POST" });
      setFeedback("Class and all linked bookings cancelled.");
      await refresh();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Failed to cancel class.");
    }
  };

  const handleUpdateDelivery = async (next: {
    deliveryMode: ClassDeliveryMode;
    meetingUrl: string | null;
    location: string | null;
  }): Promise<string | null> => {
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/classes/${cls.id}`, {
        method: "PATCH",
        ifMatch: etag ?? cls.version ?? 1,
        body: next,
      });
      setFeedback("Class format and meeting link updated.");
      await refresh();
      return null;
    } catch (err) {
      return err instanceof ApiProblemError ? err.message : "Failed to update class format.";
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={cls.name}
        subtitle={`${new Date(cls.startsAt).toLocaleString()} · Capacity ${booked.length}/${cls.capacity}`}
        backHref="/classes"
        backLabel="Classes"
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
        <p role="status" className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-sm">
          {feedback}
        </p>
      ) : null}

      <ClassDeliveryCard
        deliveryMode={cls.deliveryMode ?? "in_person"}
        meetingUrl={cls.meetingUrl ?? null}
        location={cls.location ?? null}
        scheduled={isDesk && cls.status === "scheduled"}
        onSave={isDesk ? handleUpdateDelivery : undefined}
      />

      {isDesk && cls.status === "scheduled" ? (
        <Card>
          <CardTitle>Book member (staff only)</CardTitle>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <MemberCombobox
              id="cls-book-member"
              label="Member to book"
              value={selectedMemberId}
              onChange={(nextId) => setSelectedMemberId(nextId)}
              placeholder="Search member by name, code, or phone…"
              className="min-w-0 flex-1"
            />
            <Button type="button" onClick={() => void handleBook()}>
              Book seat
            </Button>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle>Booked ({booked.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {booked.map((b) => (
              <li key={b.id} className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
                <span>{b.memberName ?? b.memberId}</span>
                {isDesk ? (
                <button
                  type="button"
                  onClick={() => void handleCancelBooking(b.id)}
                  className="text-xs font-medium text-[var(--color-danger-text)] hover:underline"
                >
                  Cancel
                </button>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardTitle>FIFO Waitlist ({waitlisted.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-sm">
            {waitlisted.map((b) => (
              <li key={b.id} className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
                <span>
                  #{b.waitlistSeq} · {b.memberName ?? b.memberId}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardTitle>Skipped log ({skipped.length})</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {skipped.map((b) => (
              <li key={b.id} className="rounded bg-[var(--color-bg-subtle)] p-2">
                <strong>{b.memberName ?? b.memberId}</strong>: {b.skipReason}
              </li>
            ))}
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
        onConfirm={() => void handleCancelClass()}
      />
    </div>
  );
}
