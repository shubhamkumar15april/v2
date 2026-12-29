"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { useApiPages } from "@/shared/api/use-api-read";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { createAnnouncement, listAnnouncements, type AnnouncementAudience } from "../api/announcements";
import { formatDateTime, formatStatus } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { wallInputToIso, zonedTimestamp } from "@/shared/lib/zoned-time";
import { RequiredMark } from "@/shared/ui/required-mark";
import { DemoData } from "@/shared/auth/demo-data";
import { Notice } from "@/shared/ui/notice";
import { FormSheet } from "@/shared/ui/form-sheet";
import { NoMatches } from "@/shared/ui/empty-state";
import { Megaphone, Plus } from "lucide-react";
import { FilterBar, FilterSelect } from "@/shared/ui/filter-bar";
import { Toast } from "@/shared/ui/toast";
import { SkeletonCards } from "@/shared/ui/skeleton";

function AnnouncementsView() {
  const { apiFetch } = useSession();
  const { prefs } = useCustomization();
  const timeZone = useBranchTimeZone();
  const annView = prefs.views.announcements;
  const [audienceFilterOverride, setAudienceFilterOverride] = useState<string | null>(null);
  const audienceFilter = audienceFilterOverride ?? annView.defaultFilter;
  const announcements = useApiPages(
    `announcements/${annView.pageSize}`,
    (api, cursor) => listAnnouncements(api, { limit: annView.pageSize, cursor }),
    "Failed to load announcements.",
  );
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<AnnouncementAudience>("all_staff");
  // datetime-local values are branch wall time ("YYYY-MM-DDTHH:mm"), like the class form.
  const [publishAt, setPublishAt] = useState(() =>
    zonedTimestamp(new Date().toISOString(), timeZone).slice(0, 16).replace(" ", "T"),
  );
  const [expiresAt, setExpiresAt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canManage = useCan()("announcements.manage");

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
      setAdding(false);
      setFeedback("Announcement published.");
      await announcements.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create announcement.");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredItems = announcements.items.filter((a) => audienceFilter === "all" || a.audience === audienceFilter);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Announcements"
        subtitle="Post notices to members or staff for a set period"
        actions={
          <>
            {canManage ? (
              <Button
                type="button"
                onClick={() => {
                  setError(null);
                  setAdding(true);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New announcement
              </Button>
            ) : null}
          </>
        }
      />

      <Notice tone="error">{adding ? null : error}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      <FilterBar
        view={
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
      >
        <FilterSelect label="Audience" value={audienceFilter} neutral="all" onChange={setAudienceFilterOverride}>
          <option value="all">All audiences</option>
          <option value="all_staff">All staff</option>
          <option value="trainers">Trainers only</option>
          <option value="members">Members</option>
        </FilterSelect>
      </FilterBar>

      <ReadSection
        read={announcements}
        label="announcements"
        placeholder={<SkeletonCards label="announcements" lines={2} />}
      >
        {() =>
          filteredItems.length === 0 ? (
            <NoMatches
              what="announcements"
              active={audienceFilter !== "all"}
              more={announcements.hasMore}
              onClear={() => setAudienceFilterOverride("all")}
              icon={Megaphone}
            />
          ) : (
            <div
              className={`grid items-stretch @3xl:grid-cols-2 @7xl:grid-cols-3 ${annView.density === "compact" ? "gap-3" : "gap-5"}`}
            >
              {filteredItems.map((a) => (
                <Card
                  key={a.id}
                  className={annView.density === "compact" ? "flex flex-col gap-1.5 p-4" : "flex flex-col gap-2.5"}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle>{a.title}</CardTitle>
                    <StatusBadge tone="scheduled" label={formatStatus(a.audience)} />
                  </div>
                  <p className="text-sm text-[var(--color-text-primary)]">{a.body}</p>
                  <p className="mt-auto pt-1 text-xs text-[var(--color-text-secondary)]">
                    Publish: {formatDateTime(a.publishAt, timeZone)}
                    {a.expiresAt ? ` · Expires: ${formatDateTime(a.expiresAt, timeZone)}` : ""}
                  </p>
                </Card>
              ))}
            </div>
          )
        }
      </ReadSection>
      <LoadMore read={announcements} label="Load more announcements" />
      <FormSheet open={adding} onOpenChange={setAdding} title="New announcement" error={error}>
        <form onSubmit={handleCreate} className="grid gap-3 @sm:grid-cols-2">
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
              className="field w-full"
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
              className="field w-full"
            >
              <option value="all_staff">All staff</option>
              <option value="trainers">Trainers only</option>
              <option value="members">Members</option>
            </select>
          </div>
          <div className="@sm:col-span-2">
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
              className="field w-full"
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
              className="field w-full"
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
              className="field w-full"
            />
          </div>
          <div className="@sm:col-span-2">
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? "Publishing…" : "Publish announcement"}
            </Button>
          </div>
        </form>
      </FormSheet>
    </div>
  );
}

export default function AnnouncementsScreen() {
  return (
    <DemoData>
      <AnnouncementsView />
    </DemoData>
  );
}
