"use client";

import React, { useState } from "react";
import { Check, Copy, ExternalLink, MapPin, Pencil, Video } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import {
  CLASS_DELIVERY_OPTIONS,
  allowsStudioLocation,
  getDeliveryBadgeTone,
  getDeliveryLabel,
  getJoinButtonLabel,
  normalizeDeliveryMode,
  requiresMeetingUrl,
  type ClassDeliveryMode,
} from "../../lib/class-delivery";
import { RequiredMark } from "@/shared/ui/required-mark";

export function ClassDeliveryCard({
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
                {copied ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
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
                  Meeting link
                  <RequiredMark />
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
