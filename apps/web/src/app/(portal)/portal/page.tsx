"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, MapPin } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { MemberStatusBadge } from "@/components/members/member-status-badge";
import type { DerivedMemberStatus } from "@/demo/types";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";
import { getDeliveryBadgeTone, getDeliveryLabel, getJoinButtonLabel } from "@/lib/class-delivery";

interface MemberPortalData {
  member: {
    id: string;
    memberCode: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    email: string | null;
    accessStatus: DerivedMemberStatus;
    currency: string;
  };
  memberships: { id: string; startDate: string; endDate: string; status: string }[];
  invoices: { id: string; number: string; status: string; totalMinor: number; outstandingMinor: number; currency: string }[];
  recentAttendance: { id: string; gymDay: string; source: string }[];
  upcomingBookings: {
    id: string;
    classId: string;
    className: string;
    startsAt: string;
    status: string;
    deliveryMode?: string;
    meetingUrl?: string | null;
    location?: string | null;
  }[];
  announcements: { id: string; title: string; body: string }[];
}

interface TrainerPortalData {
  trainerId: string;
  assignedMembers: { id: string; memberCode: string; displayName: string }[];
  upcomingClasses: {
    id: string;
    name: string;
    startsAt: string;
    endsAt: string;
    capacity: number;
    status: string;
    deliveryMode?: string;
    meetingUrl?: string | null;
    location?: string | null;
  }[];
  maintenanceTasks: { id: string; description: string; dueOn: string; status: string }[];
  announcements: { id: string; title: string; body: string; audience: string }[];
}

export default function PortalPage() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const [memberData, setMemberData] = useState<MemberPortalData | null>(null);
  const [trainerData, setTrainerData] = useState<TrainerPortalData | null>(null);
  const [delReason, setDelReason] = useState("");
  const [submittingDel, setSubmittingDel] = useState(false);
  const [loadingPortal, setLoadingPortal] = useState(!demo);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated || !user) return;
    let active = true;
    void Promise.resolve()
      .then(() => {
        if (active) setLoadingPortal(true);
      })
      .then(() => {
        if (user.role === "member") {
          return apiFetch<MemberPortalData>("/api/v1/portal/member").then(({ data }) => {
            if (active) setMemberData(data);
          });
        }
        if (user.role === "trainer") {
          return apiFetch<TrainerPortalData>("/api/v1/portal/trainer").then(({ data }) => {
            if (active) setTrainerData(data);
          });
        }
        return undefined;
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiProblemError
              ? err.message
              : `Failed to load ${user.role === "member" ? "member" : "trainer"} portal.`,
          );
        }
      })
      .finally(() => {
        if (active) setLoadingPortal(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, user]);

  const handleRequestDeletion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingDel) return;
    setError(null);
    setFeedback(null);
    setSubmittingDel(true);
    try {
      await apiFetch("/api/v1/portal/member/deletion-request", {
        method: "POST",
        body: { reason: delReason.trim() },
      });
      setDelReason("");
      setFeedback("Deletion request submitted to branch Owner.");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to submit deletion request.");
    } finally {
      setSubmittingDel(false);
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Self-Service Portal" subtitle="Member and Trainer read-only portals" />
        <Card>
          <CardTitle>Self-Service Portal (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Member and Trainer read-only portals run in server mode.</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Self-Service Portal"
        subtitle={user?.role === "trainer" ? "Your assigned members, classes, and tasks" : "Your membership, bookings, and data rights"}
      />

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">
          {feedback}
        </p>
      ) : null}

      {user?.role !== "member" && user?.role !== "trainer" ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Portal views are scoped to signed-in Member and Trainer accounts. Use the staff Overview for front-desk workflows.
          </p>
        </Card>
      ) : null}

      {loadingPortal && !memberData && !trainerData && !error ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Loading portal…</p>
        </Card>
      ) : null}

      {memberData ? (
        <div className="space-y-6">
          <Card className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle>
                {memberData.member.firstName} {memberData.member.lastName} ({memberData.member.memberCode})
              </CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">
                {memberData.member.phone ?? "No phone"} · {memberData.member.email ?? "No email"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <MemberStatusBadge status={memberData.member.accessStatus} />
              <Button asChild variant="secondary">
                <a href="/api/v1/portal/member/export" download>
                  Export my CSV
                </a>
              </Button>
            </div>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardTitle className="mb-2">Memberships</CardTitle>
              {memberData.memberships.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No active or historical memberships found.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {memberData.memberships.map((ms) => (
                    <li key={ms.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2">
                      <span className="tabular-nums">
                        {ms.startDate} to {ms.endDate}
                      </span>
                      <span className="shrink-0 font-semibold capitalize">{ms.status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <CardTitle className="mb-2">Invoices</CardTitle>
              {memberData.invoices.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No invoices on file.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {memberData.invoices.map((inv) => (
                    <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2">
                      <span className="font-mono text-xs">{inv.number}</span>
                      <span className="tabular-nums shrink-0">
                        {formatMoneyMinor(inv.totalMinor, inv.currency)} (Due: {formatMoneyMinor(inv.outstandingMinor, inv.currency)})
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardTitle className="mb-2">Upcoming Classes</CardTitle>
              {memberData.upcomingBookings.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No upcoming class bookings.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {memberData.upcomingBookings.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2">
                      <div>
                        <Link href={`/classes/${b.classId}`} className="font-medium text-[var(--color-accent-text)] hover:underline">
                          {b.className}
                        </Link>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {b.startsAt.slice(0, 16).replace("T", " ")} UTC · {b.status}
                          {b.location ? ` · ${b.location}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge
                          tone={getDeliveryBadgeTone(b.deliveryMode)}
                          label={getDeliveryLabel(b.deliveryMode)}
                        />
                        {b.meetingUrl ? (
                          <Button asChild size="sm" variant="secondary">
                            <a href={b.meetingUrl} target="_blank" rel="noopener noreferrer">
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{getJoinButtonLabel(b.deliveryMode)}</span>
                            </a>
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <CardTitle className="mb-2">Quick Links</CardTitle>
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="secondary">
                  <Link href="/workouts">My workouts</Link>
                </Button>
                <Button asChild variant="secondary">
                  <Link href="/assessments">My assessments & consent</Link>
                </Button>
                <Button asChild variant="secondary">
                  <Link href="/classes">Class schedule</Link>
                </Button>
              </div>
            </Card>

            <Card>
              <CardTitle className="mb-2">Recent Check-ins &amp; Notices</CardTitle>
              {memberData.recentAttendance.length === 0 && memberData.announcements.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No recent check-ins or announcements.</p>
              ) : (
                <div className="space-y-3 text-xs">
                  {memberData.announcements.length > 0 ? (
                    <ul className="space-y-1.5">
                      {memberData.announcements.slice(0, 3).map((a) => (
                        <li key={a.id} className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2">
                          <p className="font-semibold text-[var(--color-text-primary)]">{a.title}</p>
                          <p className="text-[var(--color-text-secondary)]">{a.body}</p>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {memberData.recentAttendance.length > 0 ? (
                    <ul className="divide-y divide-[var(--color-border)]">
                      {memberData.recentAttendance.slice(0, 5).map((att) => (
                        <li key={att.id} className="flex items-center justify-between py-1.5">
                          <span className="tabular-nums font-mono">{att.gymDay}</span>
                          <span className="text-[var(--color-text-secondary)]">{att.source}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )}
            </Card>

            <Card className="lg:col-span-2">
              <CardTitle className="mb-2">Request Account Deletion</CardTitle>
              <form onSubmit={handleRequestDeletion} className="flex flex-wrap gap-2">
                <label htmlFor="del-reason" className="sr-only">
                  Deletion reason
                </label>
                <input
                  id="del-reason"
                  required
                  value={delReason}
                  onChange={(e) => setDelReason(e.target.value)}
                  placeholder="Reason for deletion request"
                  className="min-h-11 flex-1 rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
                <Button type="submit" variant="danger" loading={submittingDel}>
                  Submit request
                </Button>
              </form>
            </Card>
          </div>
        </div>
      ) : null}

      {trainerData ? (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardTitle className="mb-2">Assigned Members</CardTitle>
              {trainerData.assignedMembers.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No members currently assigned.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {trainerData.assignedMembers.map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2">
                      <Link href={`/members/${m.id}`} className="font-medium text-[var(--color-accent-text)] hover:underline">
                        {m.displayName} ({m.memberCode})
                      </Link>
                      <div className="flex flex-wrap gap-2">
                        <Link
                          href={`/workouts?memberId=${encodeURIComponent(m.id)}`}
                          className="inline-flex min-h-9 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 text-xs font-medium hover:border-[var(--color-border-strong)]"
                        >
                          Workouts
                        </Link>
                        <Link
                          href={`/assessments?memberId=${encodeURIComponent(m.id)}`}
                          className="inline-flex min-h-9 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 text-xs font-medium hover:border-[var(--color-border-strong)]"
                        >
                          Assessments
                        </Link>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <CardTitle className="mb-2">Upcoming Classes & Assigned Tasks</CardTitle>
              {trainerData.upcomingClasses.length === 0 && trainerData.maintenanceTasks.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No upcoming classes or maintenance tasks assigned.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {trainerData.upcomingClasses.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/classes/${c.id}`} className="text-[var(--color-accent-text)] hover:underline">
                            {c.name}
                          </Link>
                          <StatusBadge
                            tone={getDeliveryBadgeTone(c.deliveryMode)}
                            label={getDeliveryLabel(c.deliveryMode)}
                          />
                        </div>
                        <p className="font-mono text-xs text-[var(--color-text-secondary)]">
                          {c.startsAt.slice(0, 16).replace("T", " ")} UTC
                          {c.location ? (
                            <span className="ml-2 inline-flex items-center gap-1 font-sans">
                              <MapPin className="h-3 w-3" aria-hidden="true" />
                              {c.location}
                            </span>
                          ) : null}
                        </p>
                      </div>
                      {c.status === "scheduled" && c.meetingUrl ? (
                        <Button asChild size="sm" variant="secondary">
                          <a href={c.meetingUrl} target="_blank" rel="noopener noreferrer">
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{getJoinButtonLabel(c.deliveryMode)}</span>
                          </a>
                        </Button>
                      ) : null}
                    </li>
                  ))}
                  {trainerData.maintenanceTasks.map((t) => (
                    <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2">
                      <Link href="/assets" className="text-[var(--color-accent-text)] hover:underline">
                        {t.description}
                      </Link>
                      <span className="shrink-0 text-xs font-medium text-[var(--color-warning-text)]">Due {t.dueOn}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          {trainerData.announcements.length > 0 ? (
            <Card>
              <CardTitle className="mb-2">Branch Announcements</CardTitle>
              <ul className="space-y-2 text-xs">
                {trainerData.announcements.slice(0, 4).map((a) => (
                  <li key={a.id} className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5">
                    <p className="font-semibold text-[var(--color-text-primary)]">{a.title}</p>
                    <p className="text-[var(--color-text-secondary)]">{a.body}</p>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
