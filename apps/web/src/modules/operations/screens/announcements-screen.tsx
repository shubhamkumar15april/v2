"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { isDemoMode } from "@/shared/config/mode";
import {
  createAnnouncement,
  listAnnouncements,
  type Announcement,
  type AnnouncementAudience,
} from "../api/announcements";
import { formatDateTime, formatStatus } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { wallInputToIso, zonedTimestamp } from "@/shared/lib/zoned-time";
import { RequiredMark } from "@/shared/ui/required-mark";

export default function AnnouncementsScreen() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const timeZone = useBranchTimeZone();
  const annView = prefs.views.announcements;
  const [audienceFilterOverride, setAudienceFilterOverride] = useState<string | null>(null);
  const audienceFilter = audienceFilterOverride ?? annView.defaultFilter;
  const [items, setItems] = useState<Announcement[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<AnnouncementAudience>("all_staff");
  // datetime-local values are branch wall time ("YYYY-MM-DDTHH:mm"), like the class form.
  const [publishAt, setPublishAt] = useState(() =>
    zonedTimestamp(new Date().toISOString(), timeZone).slice(0, 16).replace(" ", "T"),
  );
  const [expiresAt, setExpiresAt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canManage = user?.role === "owner" || user?.role === "manager";

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      setItems(await listAnnouncements(apiFetch));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load announcements.");
    }
  }, [apiFetch, authenticated, demo]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void listAnnouncements(apiFetch)
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load announcements.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      await createAnnouncement(apiFetch, {
        title: title.trim(),
        body: body.trim(),
        audience,
        publishAt: wallInputToIso(publishAt, timeZone),
        expiresAt: expiresAt ? wallInputToIso(expiresAt, timeZone) : null,
      });
      setTitle("");
      setBody("");
      setExpiresAt("");
      setFeedback("Announcement published.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create announcement.");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredItems = useMemo(() => {
    const filtered = audienceFilter === "all" ? items : items.filter((a) => a.audience === audienceFilter);
    return filtered.slice(0, annView.pageSize);
  }, [annView.pageSize, audienceFilter, items]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Announcements" subtitle="Post notices to members or staff for a set period" />
        <Card>
          <CardTitle>Announcements (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Audience-scoped announcements run in server mode.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Announcements"
        subtitle="Post notices to members or staff for a set period"
        actions={
          <ViewCustomizer
            sectionKey="announcements"
            title="Announcements"
            filterOptions={[
              { value: "all", label: "All audiences" },
              { value: "all_staff", label: "All staff" },
              { value: "trainers", label: "Trainers only" },
              { value: "members", label: "Members" },
            ]}
            onApplyFilter={setAudienceFilterOverride}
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

      {canManage ? (
        <Card>
          <CardTitle className="mb-3">Post announcement</CardTitle>
          <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="ann-title" className="mb-1 block text-xs font-medium">
                Title
                <RequiredMark />
              </label>
              <input
                id="ann-title"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ann-aud" className="mb-1 block text-xs font-medium">
                Audience
              </label>
              <select
                id="ann-aud"
                value={audience}
                onChange={(e) => setAudience(e.target.value as AnnouncementAudience)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              >
                <option value="all_staff">All staff</option>
                <option value="trainers">Trainers only</option>
                <option value="members">Members</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ann-body" className="mb-1 block text-xs font-medium">
                Message
                <RequiredMark />
              </label>
              <textarea
                id="ann-body"
                rows={3}
                required
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ann-pub" className="mb-1 block text-xs font-medium">
                Publish at
              </label>
              <input
                id="ann-pub"
                type="datetime-local"
                required
                value={publishAt}
                onChange={(e) => setPublishAt(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ann-exp" className="mb-1 block text-xs font-medium">
                Expires at (optional)
              </label>
              <input
                id="ann-exp"
                type="datetime-local"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={submitting}>
                {submitting ? "Publishing…" : "Publish announcement"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {filteredItems.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No active announcements match this view.</p>
        </Card>
      ) : (
        <div className={annView.density === "compact" ? "space-y-2" : "space-y-3"}>
          {filteredItems.map((a) => (
            <Card key={a.id} className={annView.density === "compact" ? "space-y-1.5 p-3.5" : "space-y-2"}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>{a.title}</CardTitle>
                <StatusBadge tone="scheduled" label={formatStatus(a.audience)} />
              </div>
              <p className="text-sm text-[var(--color-text-primary)]">{a.body}</p>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Publish: {formatDateTime(a.publishAt, timeZone)}
                {a.expiresAt ? ` · Expires: ${formatDateTime(a.expiresAt, timeZone)}` : ""}
              </p>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
