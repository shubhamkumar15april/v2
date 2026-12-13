"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { Check, Copy, ExternalLink, MapPin, Pencil, Video } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { MemberCombobox } from "@/components/members/member-combobox";
import {
  CLASS_DELIVERY_OPTIONS,
  allowsStudioLocation,
  getDeliveryBadgeTone,
  getDeliveryLabel,
  getJoinButtonLabel,
  normalizeDeliveryMode,
  requiresMeetingUrl,
  type ClassDeliveryMode,
} from "@/lib/class-delivery";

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

function ClassDeliveryCard({
  deliveryMode,
  meetingUrl,
  location,
  scheduled,
  onSave,
}: {
  deliveryMode: string;
  meetingUrl: string | null;
  location: string | null;
  scheduled: boolean;
  onSave?: (next: {
    deliveryMode: ClassDeliveryMode;
    meetingUrl: string | null;
    location: string | null;
  }) => Promise<string | null> | string | null;
}) {
  const normalizedMode = normalizeDeliveryMode(deliveryMode);
  const [editing, setEditing] = useState(false);
  const [draftMode, setDraftMode] = useState<ClassDeliveryMode>(normalizedMode);
  const [draftUrl, setDraftUrl] = useState(meetingUrl ?? "");
  const [draftLocation, setDraftLocation] = useState(location ?? "");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!meetingUrl) return;
    try {
      await navigator.clipboard.writeText(meetingUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSave) return;
    setFormError(null);
    setSaving(true);
    try {
      const err = await onSave({
        deliveryMode: draftMode,
        meetingUrl: requiresMeetingUrl(draftMode) ? draftUrl.trim() || null : null,
        location: allowsStudioLocation(draftMode) ? draftLocation.trim() || null : null,
      });
      if (err) {
        setFormError(err);
      } else {
        setEditing(false);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Session format & meeting link</CardTitle>
            <StatusBadge tone={getDeliveryBadgeTone(normalizedMode)} label={getDeliveryLabel(normalizedMode)} />
          </div>
          {location ? (
            <p className="flex items-center gap-1.5 text-sm text-[var(--color-text-secondary)]">
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Studio / room: {location}</span>
            </p>
          ) : null}
          {meetingUrl ? (
            <p className="flex items-center gap-1.5 break-all text-xs text-[var(--color-text-secondary)]">
              <Video className="h-4 w-4 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
              <span>{meetingUrl}</span>
            </p>
          ) : normalizedMode === "in_person" ? (
            <p className="text-xs text-[var(--color-text-secondary)]">
              In-person class. Switch to Google Meet, Zoom, or Hybrid to attach an online video link.
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {scheduled && meetingUrl ? (
            <>
              <Button asChild size="sm">
                <a href={meetingUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{getJoinButtonLabel(normalizedMode)}</span>
                </a>
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => void handleCopy()}>
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                <span>{copied ? "Copied" : "Copy link"}</span>
              </Button>
            </>
          ) : null}
          {scheduled && onSave ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                if (!editing) {
                  setDraftMode(normalizeDeliveryMode(deliveryMode));
                  setDraftUrl(meetingUrl ?? "");
                  setDraftLocation(location ?? "");
                  setFormError(null);
                }
                setEditing((v) => !v);
              }}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{editing ? "Close" : "Edit format / link"}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {editing ? (
        <form onSubmit={handleSubmit} className="mt-4 space-y-3 border-t border-[var(--color-border)] pt-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="edit-cls-delivery" className="mb-1 block text-xs font-medium">
                Class format
              </label>
              <select
                id="edit-cls-delivery"
                value={draftMode}
                onChange={(e) => setDraftMode(e.target.value as ClassDeliveryMode)}
                className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm text-[var(--color-text-primary)]"
              >
                {CLASS_DELIVERY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {allowsStudioLocation(draftMode) ? (
              <div>
                <label htmlFor="edit-cls-location" className="mb-1 block text-xs font-medium">
                  Studio / room (optional)
                </label>
                <input
                  id="edit-cls-location"
                  value={draftLocation}
                  onChange={(e) => setDraftLocation(e.target.value)}
                  placeholder="e.g. Studio A"
                  className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
            ) : null}
          </div>

          {requiresMeetingUrl(draftMode) ? (
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="edit-cls-meeting-url" className="block text-xs font-medium">
                  Meeting link (required)
                </label>
                <div className="flex items-center gap-3 text-xs">
                  {draftMode === "google_meet" || draftMode === "hybrid" ? (
                    <a
                      href="https://meet.google.com/new"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--color-accent-text)] hover:underline"
                    >
                      Create Google Meet link ↗
                    </a>
                  ) : null}
                  {draftMode === "zoom" || draftMode === "hybrid" ? (
                    <a
                      href="https://zoom.us/meeting/schedule"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--color-accent-text)] hover:underline"
                    >
                      Schedule Zoom link ↗
                    </a>
                  ) : null}
                </div>
              </div>
              <input
                id="edit-cls-meeting-url"
                type="url"
                required
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
                placeholder={
                  draftMode === "zoom" ? "https://zoom.us/j/1234567890" : "https://meet.google.com/abc-defg-hij"
                }
                className="min-h-10 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
          ) : null}

          {formError ? (
            <p role="alert" className="rounded bg-[var(--color-danger-bg)] p-2 text-xs text-[var(--color-danger-text)]">
              {formError}
            </p>
          ) : null}

          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={saving}>
              Save format & link
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </Card>
  );
}

function ServerClassDetailView({ id }: { id: string }) {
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

function DemoClassDetailView({ id }: { id: string }) {
  const { state, updateClassDelivery, bookClass, cancelBooking, cancelClass } = useDemoStore();
  const isDesk =
    state.activeRole === "owner" || state.activeRole === "manager" || state.activeRole === "reception";
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);

  const cls = state.classes.find((c) => c.id === id);
  if (!cls) {
    return (
      <div>
        <PageHeader title="Class not found" backHref="/classes" backLabel="Classes" />
      </div>
    );
  }

  const trainer = state.trainers.find((t) => t.id === cls.trainerId);
  const classBookings = state.bookings.filter((b) => b.classId === cls.id);
  const booked = classBookings.filter((b) => b.status === "booked");
  const waitlisted = classBookings.filter((b) => b.status === "waitlisted").sort((a, b) => (a.waitlistSeq ?? 0) - (b.waitlistSeq ?? 0));
  const skipped = classBookings.filter((b) => b.status === "skipped");

  return (
    <div className="space-y-6">
      <PageHeader
        title={cls.name}
        subtitle={`Trainer: ${trainer?.name ?? "Unassigned"} · ${new Date(cls.startsAt).toLocaleString()} · Capacity ${booked.length}/${cls.capacity}`}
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
        onSave={isDesk ? (next) => {
          const res = updateClassDelivery({
            classId: cls.id,
            deliveryMode: next.deliveryMode,
            meetingUrl: next.meetingUrl,
            location: next.location,
          });
          if (!res.ok) return res.error ?? "Failed to update class format.";
          setFeedback("Class format and meeting link updated.");
          return null;
        } : undefined}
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
              {state.members.filter((m) => m.status !== "anonymized").map((m) => (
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
                    : res.error ?? "Booking failed.",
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

export default function ClassDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoClassDetailView id={id} /> : <ServerClassDetailView id={id} />;
}
