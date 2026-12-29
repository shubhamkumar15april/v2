"use client";

import { useCan } from "@/shared/auth/access";
import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useApiRead } from "@/shared/api/use-api-read";
import { listTrainers } from "@/modules/catalog";
import { MemberCombobox } from "@/modules/members";
import { type ClassDeliveryMode } from "../../lib/class-delivery";
import { BookedCard, isSeat } from "./booked-card";
import { ClassDeliveryCard } from "./shared";
import {
  bookClass,
  cancelBooking,
  cancelClass,
  getClass,
  markAttendance,
  updateClass,
  type AttendanceMark,
  type Booking,
  type GymClass,
} from "../../api/classes";
import { formatDateTime } from "@/shared/lib/format";
import { Notice } from "@/shared/ui/notice";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { LoadingCard } from "@/shared/ui/loading-card";
import { Toast } from "@/shared/ui/toast";

/** Bookings carry only the member id; a member name may be joined in later. */
type ServerBookingRow = Booking;

const bookingMember = (b: ServerBookingRow) =>
  b.memberName ? `${b.memberName}${b.memberCode ? ` (${b.memberCode})` : ""}` : (b.memberCode ?? b.memberId);

export function ServerClassDetailView({ id }: { id: string }) {
  const { authenticated, apiFetch } = useSession();
  const can = useCan();
  const isDesk = can("classes.manage");
  const canBook = can("bookings.manage");
  const [cls, setCls] = useState<GymClass | null>(null);
  const [etag, setEtag] = useState<string | null>(null);
  const [bookings, setBookings] = useState<ServerBookingRow[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const editMode = useEditMode();
  const timeZone = useBranchTimeZone();

  // Only for changing the class, so the page still opens with one request.
  const trainers = useApiRead(
    editMode.on && isDesk ? "class/trainers" : null,
    (api) => listTrainers(api),
    "Could not load trainers.",
  );

  const refresh = useCallback(async () => {
    try {
      const c = await getClass(apiFetch, id);
      setCls(c.item);
      setEtag(c.etag);
      setBookings(c.item.bookings);
    } catch {
      // ignore
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    getClass(apiFetch, id)
      .then((c) => {
        if (!active) return;
        setCls(c.item);
        setEtag(c.etag);
        setBookings(c.item.bookings);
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
      <div className="space-y-6">
        <PageHeader title="Class details" backHref="/classes" />
        {loadError ? <Notice tone="error">{loadError}</Notice> : <LoadingCard label="class details" />}
      </div>
    );
  }

  const booked = bookings.flatMap((b) =>
    isSeat(b.status) ? [{ id: b.id, name: bookingMember(b), status: b.status }] : [],
  );
  const waitlisted = bookings
    .filter((b) => b.status === "waitlisted")
    .sort((a, b) => (a.waitlistSeq ?? 0) - (b.waitlistSeq ?? 0));
  const skipped = bookings.filter((b) => b.status === "skipped");

  const handleBook = async () => {
    if (!selectedMemberId) return;
    setFeedback(null);
    setProblem(null);
    try {
      const data = await bookClass(apiFetch, cls.id, selectedMemberId);
      setFeedback(`Booking status: ${data.status}${data.waitlistPosition ? ` (#${data.waitlistPosition})` : ""}`);
      await refresh();
    } catch (err) {
      setProblem(err instanceof ApiProblemError ? err.message : "Booking failed.");
    }
  };

  const handleCancelBooking = async (bookingId: string) => {
    setFeedback(null);
    setProblem(null);
    try {
      const data = await cancelBooking(apiFetch, bookingId);
      setFeedback(
        data.promotedBookingId
          ? "Booking cancelled; the next person on the waitlist has the seat."
          : "Booking cancelled; FIFO waitlist evaluated.",
      );
      await refresh();
    } catch (err) {
      setProblem(err instanceof ApiProblemError ? err.message : "Failed to cancel booking.");
    }
  };

  const handleMark = async (marks: AttendanceMark[]) => {
    setFeedback(null);
    setProblem(null);
    try {
      await markAttendance(apiFetch, cls.id, etag ?? cls.version, marks);
      await refresh();
    } catch (err) {
      setProblem(err instanceof ApiProblemError ? err.message : "Attendance was not saved.");
    }
  };

  const handleCancelClass = async () => {
    setCancelConfirmOpen(false);
    setProblem(null);
    try {
      await cancelClass(apiFetch, cls.id, etag ?? cls.version);
      setFeedback("Class and all linked bookings cancelled.");
      await refresh();
    } catch (err) {
      setProblem(err instanceof ApiProblemError ? err.message : "Failed to cancel class.");
    }
  };

  const handleUpdateDelivery = async (next: {
    deliveryMode: ClassDeliveryMode;
    meetingUrl: string | null;
    location: string | null;
    trainerId?: string;
  }): Promise<string | null> => {
    setFeedback(null);
    setProblem(null);
    try {
      await updateClass(apiFetch, cls.id, etag ?? cls.version, next);
      setFeedback("Class updated.");
      await refresh();
      return null;
    } catch (err) {
      return err instanceof ApiProblemError ? err.message : "Failed to update the class.";
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={cls.name}
        subtitle={`${formatDateTime(cls.startsAt, timeZone)} · Capacity ${booked.length}/${cls.capacity}`}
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
          <BookedCard
            seats={booked}
            startsAt={cls.startsAt}
            canEdit={canBook && cls.status === "scheduled"}
            onCancel={handleCancelBooking}
            onMark={handleMark}
          />
        </div>

        <div className="@container space-y-6">
          <ClassDeliveryCard
            key={editMode.on ? "edit" : "read"}
            mode={editMode}
            deliveryMode={cls.deliveryMode ?? "in_person"}
            meetingUrl={cls.meetingUrl ?? null}
            location={cls.location ?? null}
            trainer={{
              id: cls.trainerId ?? null,
              name: trainers.data?.find((t) => t.id === cls.trainerId)?.name,
              options: trainers.data,
              error: trainers.error,
            }}
            scheduled={isDesk && cls.status === "scheduled"}
            onSave={isDesk ? handleUpdateDelivery : undefined}
          />
          <Card>
            <CardTitle>Waitlist ({waitlisted.length})</CardTitle>
            {waitlisted.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--color-text-secondary)]">Nobody is waiting.</p>
            ) : null}
            <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
              {waitlisted.map((b) => (
                <li key={b.id} className="flex items-center justify-between py-2.5">
                  <span>
                    #{b.waitlistSeq} · {bookingMember(b)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          {skipped.length > 0 ? (
            <Card>
              <CardTitle>Skipped log ({skipped.length})</CardTitle>
              <ul className="mt-3 space-y-2 text-sm">
                {skipped.map((b) => (
                  <li key={b.id} className="rounded bg-[var(--color-bg-subtle)] p-2">
                    <strong>{bookingMember(b)}</strong>: {b.skipReason}
                  </li>
                ))}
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
        onConfirm={() => void handleCancelClass()}
      />
    </div>
  );
}
