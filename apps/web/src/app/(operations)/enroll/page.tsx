"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useDemoStore } from "@/demo/demo-store";
import { addDaysIso, formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { MemberCombobox } from "@/components/members/member-combobox";

interface ServerPlan {
  id: string;
  name: string;
  active: boolean;
  versions: { id: string; versionNo: number; durationDays: number; priceMinor: number; currency: string }[];
}

interface ServerTrainerOpt {
  id: string;
  name: string;
  status: string;
}

function ServerEnrollContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialMemberId = searchParams.get("memberId") ?? "";
  const { user, authenticated, apiFetch } = useSession();

  const [plans, setPlans] = useState<ServerPlan[]>([]);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [trainers, setTrainers] = useState<ServerTrainerOpt[]>([]);
  const [mode, setMode] = useState<"new" | "existing">(initialMemberId ? "existing" : "new");
  const [memberId, setMemberId] = useState(initialMemberId);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [planVersionId, setPlanVersionId] = useState("");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [trainerId, setTrainerId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<{ items: ServerPlan[] }>("/api/v1/plans"),
      apiFetch<{ items: ServerTrainerOpt[] }>("/api/v1/trainers"),
      apiFetch<{ gymDay: string }>("/api/v1/overview"),
    ])
      .then(([pl, tr, ov]) => {
        if (!active) return;
        const activePlans = pl.data.items.filter((p) => p.active && p.versions.length > 0);
        setPlans(activePlans);
        setTrainers(tr.data.items.filter((t) => t.status === "active"));
        setStartDate(ov.data.gymDay);
        if (activePlans[0]) {
          const latest = activePlans[0].versions.at(-1);
          if (latest) setPlanVersionId(latest.id);
        }
        setLoadError(null);
        setPlansLoaded(true);
      })
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load enrollment options.");
          setPlansLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated]);

  const selectedVersion = plans.flatMap((p) => p.versions).find((v) => v.id === planVersionId);
  const previewEndDate = selectedVersion ? addDaysIso(startDate, selectedVersion.durationDays - 1) : "—";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === "existing" && !memberId) {
      setError("Select an existing member from the search list first.");
      return;
    }
    setSubmitting(true);
    try {
      const { data } = await apiFetch<{ member: { id: string }; invoice?: { id: string } }>("/api/v1/enrollments", {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: {
          memberId: mode === "existing" ? memberId : null,
          member:
            mode === "new"
              ? {
                  firstName: firstName.trim(),
                  lastName: lastName.trim(),
                  phone: phone.trim() || null,
                  email: email.trim() || null,
                  notes: null,
                  legacyReference: null,
                  allowDuplicatePhone: false,
                  duplicatePhoneReason: null,
                }
              : null,
          planVersionId,
          startDate,
          trainerId: trainerId || null,
        },
      });
      router.push(
        data.invoice?.id
          ? `/members/${data.member.id}?enrolled=1&invoiceId=${encodeURIComponent(data.invoice.id)}`
          : `/members/${data.member.id}?enrolled=1`,
      );
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Enrollment failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Enroll member" subtitle="Atomic member, membership, and open invoice creation" backHref="/members" backLabel="Members" />

      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="xl:col-span-8">
          <form onSubmit={handleSubmit} className="space-y-5">
          {loadError ? (
            <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-xs font-medium text-[var(--color-danger-text)]">
              {loadError}
            </p>
          ) : plansLoaded && plans.length === 0 ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 p-3.5 text-xs"
            >
              <div>
                <p className="font-semibold text-[var(--color-warning-text)]">No active membership plans found</p>
                <p className="mt-0.5 text-[var(--color-text-secondary)]">
                  Create a membership plan first to enroll with an invoice, or add a basic member profile now.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {user?.role === "owner" ? (
                  <Link
                    href="/plans"
                    className="inline-flex min-h-9 items-center rounded-lg bg-[var(--color-accent)] px-3 text-xs font-semibold text-[var(--color-accent-ink)]"
                  >
                    Create plan →
                  </Link>
                ) : (
                  <span className="text-xs font-medium text-[var(--color-warning-text)]">
                    Ask an Owner to create a plan
                  </span>
                )}
                <Link
                  href="/members/new"
                  className="inline-flex min-h-9 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)]"
                >
                  Add member only
                </Link>
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              aria-pressed={mode === "new"}
              onClick={() => setMode("new")}
              className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${mode === "new" ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]" : "border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"}`}
            >
              New member
            </button>
            <button
              type="button"
              aria-pressed={mode === "existing"}
              onClick={() => setMode("existing")}
              className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${mode === "existing" ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]" : "border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"}`}
            >
              Existing member
            </button>
          </div>

          {mode === "existing" ? (
            <MemberCombobox
              id="existing-member"
              label="Select member (required)"
              required
              value={memberId}
              onChange={(nextId) => setMemberId(nextId)}
              placeholder="Search existing member by name, code, or phone…"
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="enr-first" className="mb-1 block text-sm font-medium">
                  First name (required)
                </label>
                <input
                  id="enr-first"
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="enr-last" className="mb-1 block text-sm font-medium">
                  Last name (required)
                </label>
                <input
                  id="enr-last"
                  required
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="enr-phone" className="mb-1 block text-sm font-medium">
                  Phone
                </label>
                <input
                  id="enr-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+919000000088"
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="enr-email" className="mb-1 block text-sm font-medium">
                  Email
                </label>
                <input
                  id="enr-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="member@example.com"
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="enr-plan" className="mb-1 block text-sm font-medium">
                Active plan (required)
              </label>
              <select
                id="enr-plan"
                required
                value={planVersionId}
                onChange={(e) => setPlanVersionId(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
              >
                {plans.length === 0 ? (
                  <option value="">
                    {plansLoaded ? "No active plans — create one in Plans first" : "Loading active plans..."}
                  </option>
                ) : (
                  plans.map((p) => {
                    const v = p.versions.at(-1);
                    if (!v) return null;
                    return (
                      <option key={v.id} value={v.id}>
                        {p.name} — {formatMoneyMinor(v.priceMinor, v.currency)}
                      </option>
                    );
                  })
                )}
              </select>
            </div>
            <div>
              <label htmlFor="enr-start" className="mb-1 block text-sm font-medium">
                Start date (required)
              </label>
              <input
                id="enr-start"
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="enr-trainer" className="mb-1 block text-sm font-medium">
              Assign trainer (optional)
            </label>
            <select
              id="enr-trainer"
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

          {error ? (
            <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs font-medium text-[var(--color-danger-text)]">
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={submitting || !planVersionId} className="w-full">
            {submitting ? "Enrolling..." : "Confirm enrollment & create invoice"}
          </Button>
        </form>
      </Card>

      <div className="space-y-4 xl:col-span-4">
        <Card className="space-y-3">
          <CardTitle className="text-sm">Live Enrollment Summary</CardTitle>
          <dl className="space-y-2 text-xs">
            <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
              <dt className="text-[var(--color-text-secondary)]">Inclusive end date</dt>
              <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">{previewEndDate}</dd>
            </div>
            <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
              <dt className="text-[var(--color-text-secondary)]">Open invoice total</dt>
              <dd className="font-semibold text-[var(--color-accent-text)] tabular-nums">
                {selectedVersion ? formatMoneyMinor(selectedVersion.priceMinor, selectedVersion.currency) : "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-[var(--color-text-secondary)]">Billing mode</dt>
              <dd className="text-[var(--color-text-primary)]">Instant open invoice</dd>
            </div>
          </dl>
        </Card>

        <Card className="space-y-2.5 text-xs text-[var(--color-text-secondary)]">
          <CardTitle className="text-sm">Front-Desk Checklist</CardTitle>
          <ul className="list-disc space-y-1.5 pl-4">
            <li>Phone numbers are unique per branch unless an Owner grants an override.</li>
            <li>Membership activation, trainer assignment, and invoice creation commit in one transaction.</li>
            <li>Record payment right after enrollment from the member profile or Billing tab.</li>
          </ul>
        </Card>
      </div>
    </div>
    </div>
  );
}

function DemoEnrollContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialMemberId = searchParams.get("memberId") ?? "";

  const { state, enrollMember } = useDemoStore();
  const activePlans = state.plans.filter((p) => p.active);

  const [mode, setMode] = useState<"new" | "existing">(initialMemberId ? "existing" : "new");
  const [memberId, setMemberId] = useState(initialMemberId);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [planVersionId, setPlanVersionId] = useState(activePlans[0]?.currentVersionId ?? "");
  const [startDate, setStartDate] = useState(state.todayGymDay);
  const [trainerId, setTrainerId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const selectedVersion = activePlans.flatMap((p) => p.versions).find((v) => v.id === planVersionId);
  const previewEndDate = selectedVersion ? addDaysIso(startDate, selectedVersion.durationDays - 1) : "—";

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = enrollMember({
      memberId: mode === "existing" ? memberId : null,
      newMember: mode === "new"
        ? {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            phone: phone.trim() || null,
            email: email.trim() || null,
            notes: null,
          }
        : undefined,
      planVersionId,
      startDate,
      trainerId: trainerId || null,
    });
    if (!res.ok || !res.data) {
      setError(res.error ?? "Enrollment failed.");
      return;
    }
    router.push(`/members/${res.data.member.id}?enrolled=1&invoiceId=${encodeURIComponent(res.data.invoice.id)}`);
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Enroll member" subtitle="Atomic member, membership, and open invoice creation" backHref="/members" backLabel="Members" />

      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="xl:col-span-8">
          <form onSubmit={handleSubmit} className="space-y-5">
          {activePlans.length === 0 ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 p-3.5 text-xs"
            >
              <div>
                <p className="font-semibold text-[var(--color-warning-text)]">No active membership plans found</p>
                <p className="mt-0.5 text-[var(--color-text-secondary)]">
                  Create a membership plan first to enroll with an invoice, or add a basic member profile now.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {state.activeRole === "owner" ? (
                  <Link
                    href="/plans"
                    className="inline-flex min-h-9 items-center rounded-lg bg-[var(--color-accent)] px-3 text-xs font-semibold text-[var(--color-accent-ink)]"
                  >
                    Create plan →
                  </Link>
                ) : (
                  <span className="text-xs font-medium text-[var(--color-warning-text)]">
                    Ask an Owner to create a plan
                  </span>
                )}
                <Link
                  href="/members/new"
                  className="inline-flex min-h-9 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-xs font-semibold text-[var(--color-text-primary)]"
                >
                  Add member only
                </Link>
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              aria-pressed={mode === "new"}
              onClick={() => setMode("new")}
              className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${mode === "new" ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]" : "border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"}`}
            >
              New member
            </button>
            <button
              type="button"
              aria-pressed={mode === "existing"}
              onClick={() => setMode("existing")}
              className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${mode === "existing" ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]" : "border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"}`}
            >
              Existing member
            </button>
          </div>

          {mode === "existing" ? (
            <MemberCombobox
              id="existing-member"
              label="Select member (required)"
              required
              value={memberId}
              onChange={(nextId) => setMemberId(nextId)}
              placeholder="Search member by name, code, or phone…"
              localOptions={state.members
                .filter((m) => m.status !== "anonymized")
                .map((m) => ({
                  id: m.id,
                  memberCode: m.memberCode,
                  displayName: `${m.firstName} ${m.lastName}`,
                  phone: m.phone,
                  accessStatus: m.status,
                }))}
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="enr-first" className="mb-1 block text-sm font-medium">
                  First name (required)
                </label>
                <input
                  id="enr-first"
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="enr-last" className="mb-1 block text-sm font-medium">
                  Last name (required)
                </label>
                <input
                  id="enr-last"
                  required
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="enr-phone" className="mb-1 block text-sm font-medium">
                  Phone
                </label>
                <input
                  id="enr-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+919000000088"
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
              <div>
                <label htmlFor="enr-email" className="mb-1 block text-sm font-medium">
                  Email
                </label>
                <input
                  id="enr-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="member@example.com"
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
                />
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="enr-plan" className="mb-1 block text-sm font-medium">
                Active plan (required)
              </label>
              <select
                id="enr-plan"
                required
                value={planVersionId}
                onChange={(e) => setPlanVersionId(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
              >
                {activePlans.length === 0 ? (
                  <option value="">No active plans — create one in Plans first</option>
                ) : (
                  activePlans.map((p) => {
                    const v = p.versions.find((ver) => ver.id === p.currentVersionId);
                    return (
                      <option key={p.id} value={p.currentVersionId}>
                        {p.name} — {v ? formatMoneyMinor(v.priceMinor, v.currency) : ""}
                      </option>
                    );
                  })
                )}
              </select>
            </div>
            <div>
              <label htmlFor="enr-start" className="mb-1 block text-sm font-medium">
                Start date (required)
              </label>
              <input
                id="enr-start"
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="enr-trainer" className="mb-1 block text-sm font-medium">
              Assign trainer (optional)
            </label>
            <select
              id="enr-trainer"
              value={trainerId}
              onChange={(e) => setTrainerId(e.target.value)}
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
            >
              <option value="">No trainer</option>
              {state.trainers
                .filter((t) => t.status === "active")
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
          </div>

          {error ? (
            <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-2.5 text-xs font-medium text-[var(--color-danger-text)]">
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={!planVersionId} className="w-full">
            Confirm enrollment &amp; create invoice
          </Button>
        </form>
      </Card>

      <div className="space-y-4 xl:col-span-4">
        <Card className="space-y-3">
          <CardTitle className="text-sm">Live Enrollment Summary</CardTitle>
          <dl className="space-y-2 text-xs">
            <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
              <dt className="text-[var(--color-text-secondary)]">Inclusive end date</dt>
              <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">{previewEndDate}</dd>
            </div>
            <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
              <dt className="text-[var(--color-text-secondary)]">Open invoice total</dt>
              <dd className="font-semibold text-[var(--color-accent-text)] tabular-nums">
                {selectedVersion ? formatMoneyMinor(selectedVersion.priceMinor, selectedVersion.currency) : "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-[var(--color-text-secondary)]">Billing mode</dt>
              <dd className="text-[var(--color-text-primary)]">Instant open invoice</dd>
            </div>
          </dl>
        </Card>

        <Card className="space-y-2.5 text-xs text-[var(--color-text-secondary)]">
          <CardTitle className="text-sm">Front-Desk Checklist</CardTitle>
          <ul className="list-disc space-y-1.5 pl-4">
            <li>Switch to Existing Member when adding a renewal or new plan cycle.</li>
            <li>Every plan version locks price and duration at enrollment time.</li>
          </ul>
        </Card>
      </div>
    </div>
    </div>
  );
}

export default function EnrollPage() {
  const demo = isDemoMode();
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading enrollment...</p>}>
      {demo ? <DemoEnrollContent /> : <ServerEnrollContent />}
    </Suspense>
  );
}
