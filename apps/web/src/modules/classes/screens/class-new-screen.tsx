"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/shared/config/mode";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import {
  CLASS_DELIVERY_OPTIONS,
  allowsStudioLocation,
  requiresMeetingUrl,
  type ClassDeliveryMode,
} from "../lib/class-delivery";
import { listTrainers, type Trainer } from "@/modules/catalog";
import { createClass as createServerClass } from "../api/classes";
import { RequiredMark } from "@/shared/ui/required-mark";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { dayInZone, zonedWallTimeToIso } from "@/shared/lib/zoned-time";

export default function ClassNewScreen() {
  const router = useRouter();
  const demo = isDemoMode();
  const { state, createClass } = useDemoStore();
  const { authenticated, apiFetch } = useSession();
  // The date and times typed here are the branch's wall clock.
  const timeZone = useBranchTimeZone();

  const [serverTrainers, setServerTrainers] = useState<Trainer[]>([]);
  const [name, setName] = useState("");
  const [trainerId, setTrainerId] = useState("");
  const [date, setDate] = useState(() => dayInZone(new Date(), timeZone));
  const [startTime, setStartTime] = useState("07:00");
  const [endTime, setEndTime] = useState("08:00");
  const [capacity, setCapacity] = useState(12);
  const [deliveryMode, setDeliveryMode] = useState<ClassDeliveryMode>("in_person");
  const [meetingUrl, setMeetingUrl] = useState("");
  const [location, setLocation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void listTrainers(apiFetch)
      .then((items) => {
        if (active) setServerTrainers(items.filter((t) => t.status === "active"));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  const trainers = demo ? state.trainers : serverTrainers;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (demo) {
      const res = createClass({
        name,
        trainerId: trainerId || null,
        startsAt: zonedWallTimeToIso(date, startTime, timeZone),
        endsAt: zonedWallTimeToIso(date, endTime, timeZone),
        capacity,
        deliveryMode,
        meetingUrl: requiresMeetingUrl(deliveryMode) ? meetingUrl.trim() || null : null,
        location: allowsStudioLocation(deliveryMode) ? location.trim() || null : null,
      });
      if (!res.ok || !res.data) {
        setError(res.error ?? "Failed to create class.");
        return;
      }
      router.push(`/classes/view?id=${res.data.id}`);
      return;
    }

    setSubmitting(true);
    try {
      const data = await createServerClass(apiFetch, {
        name: name.trim(),
        trainerId: trainerId || null,
        startsAt: zonedWallTimeToIso(date, startTime, timeZone),
        endsAt: zonedWallTimeToIso(date, endTime, timeZone),
        capacity,
        deliveryMode,
        meetingUrl: requiresMeetingUrl(deliveryMode) ? meetingUrl.trim() || null : null,
        location: allowsStudioLocation(deliveryMode) ? location.trim() || null : null,
      });
      router.push(`/classes/view?id=${data.id}`);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create class.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Create class" subtitle="Schedule studio, hybrid, or online sessions" backHref="/classes" />
      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="xl:col-span-8">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="cls-name" className="mb-1 block text-sm font-medium">
                Class name
                <RequiredMark />
              </label>
              <input
                id="cls-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="cls-trainer" className="mb-1 block text-sm font-medium">
                Trainer (optional)
              </label>
              <select
                id="cls-trainer"
                value={trainerId}
                onChange={(e) => setTrainerId(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
              >
                <option value="">No trainer</option>
                {trainers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="cls-date" className="mb-1 block text-sm font-medium">
                  Date
                </label>
                <input
                  id="cls-date"
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="cls-start" className="mb-1 block text-sm font-medium">
                  Start
                </label>
                <input
                  id="cls-start"
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="cls-end" className="mb-1 block text-sm font-medium">
                  End
                </label>
                <input
                  id="cls-end"
                  type="time"
                  required
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="cls-cap" className="mb-1 block text-sm font-medium">
                Capacity
                <RequiredMark />
              </label>
              <input
                id="cls-cap"
                type="number"
                min={1}
                required
                value={capacity}
                onChange={(e) => setCapacity(Number(e.target.value))}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="cls-delivery" className="mb-1 block text-sm font-medium">
                Class format
              </label>
              <select
                id="cls-delivery"
                value={deliveryMode}
                onChange={(e) => setDeliveryMode(e.target.value as ClassDeliveryMode)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm text-[var(--color-text-primary)]"
              >
                {CLASS_DELIVERY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                {CLASS_DELIVERY_OPTIONS.find((opt) => opt.value === deliveryMode)?.hint}
              </p>
            </div>

            {allowsStudioLocation(deliveryMode) ? (
              <div>
                <label htmlFor="cls-location" className="mb-1 block text-sm font-medium">
                  Studio / room {deliveryMode === "hybrid" ? "(optional for in-person attendees)" : "(optional)"}
                </label>
                <input
                  id="cls-location"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Studio A or Main Barbell Bay"
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
            ) : null}

            {requiresMeetingUrl(deliveryMode) ? (
              <div>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="cls-meeting-url" className="block text-sm font-medium">
                    Meeting link
                    <RequiredMark />
                  </label>
                  <div className="flex items-center gap-3 text-xs">
                    {deliveryMode === "google_meet" || deliveryMode === "hybrid" ? (
                      <a
                        href="https://meet.google.com/new"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--color-accent-text)] hover:underline"
                      >
                        Create Google Meet link ↗
                      </a>
                    ) : null}
                    {deliveryMode === "zoom" || deliveryMode === "hybrid" ? (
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
                  id="cls-meeting-url"
                  type="url"
                  required
                  value={meetingUrl}
                  onChange={(e) => setMeetingUrl(e.target.value)}
                  placeholder={
                    deliveryMode === "zoom" ? "https://zoom.us/j/1234567890" : "https://meet.google.com/abc-defg-hij"
                  }
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
            ) : null}

            {error ? (
              <p
                role="alert"
                className="rounded bg-[var(--color-danger-bg)] p-2.5 text-xs text-[var(--color-danger-text)]"
              >
                {error}
              </p>
            ) : null}

            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Saving..." : "Save class"}
            </Button>
          </form>
        </Card>

        <div className="space-y-4 xl:col-span-4">
          <Card className="space-y-2.5 text-xs text-[var(--color-text-secondary)]">
            <CardTitle className="text-sm">Class scheduling rules</CardTitle>
            <ul className="list-disc space-y-1.5 pl-4">
              <li>Trainers cannot be double-booked on overlapping time slots.</li>
              <li>Members booking past capacity automatically enter an ordered waitlist.</li>
              <li>Online and Hybrid classes require a valid Google Meet or Zoom URL.</li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
