import { useCan } from "@/shared/auth/access";
import Link from "next/link";
import {
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  CreditCard,
  Fingerprint,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { isDemoMode } from "@/shared/config/mode";
import { cn } from "@/shared/lib/utils";
import type { CommandCenterProps } from "./model";

/** Row 2: front-desk quick check-in, and the desk's instructions and set-up checklist. */
export function FrontDeskSection(
  props: CommandCenterProps & {
    checkInBusyId: string | null;
    setCheckInBusyId: (id: string | null) => void;
    checkInStatus: { ok: boolean; message: string } | null;
    setCheckInStatus: (status: { ok: boolean; message: string } | null) => void;
  },
) {
  const can = useCan();
  const { checkInBusyId, setCheckInBusyId, checkInStatus, setCheckInStatus } = props;
  const demo = isDemoMode();
  const onboardingSteps = [
    {
      label: "Create a membership plan",
      done: props.onboarding.hasPlan,
      href: can("plans.manage") ? "/plans" : "/overview",
    },
    { label: "Enroll your first member", done: props.onboarding.hasMember, href: "/members/new" },
    { label: "Create your first class", done: props.onboarding.hasClass, href: "/classes/new" },
    ...(can("providers.read")
      ? [{ label: "Set up Pay now", done: props.onboarding.hasPaymentConfig, href: "/billing/pay-now" }]
      : []),
    { label: "Check in first member", done: props.onboarding.hasCheckIn, href: "/attendance" },
  ];
  // Classes and money taken are part of the checklist: nothing is called open before they are in.
  const checklistReady = !props.waitingFor?.classes && !props.waitingFor?.figures;
  const onboardingDoneCount = onboardingSteps.filter((s) => s.done).length;
  return (
    <div className="grid min-w-0 items-start gap-6 @4xl:grid-cols-3">
      <Card className="flex flex-col justify-between space-y-4 @4xl:col-span-2">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Front-desk check-in &amp; shift hub</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Admit members at reception or inspect today&apos;s queue
              </p>
            </div>
            <Link href="/attendance" className="text-xs font-semibold text-[var(--color-accent-text)] hover:underline">
              Full check-in log
            </Link>
          </div>

          {props.onQuickCheckInQueryChange ? (
            <div className="space-y-2.5">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Quick member check-in search"
                  placeholder="Type member name, phone, or code (e.g. M-000001) to check in..."
                  value={props.quickCheckInQuery ?? ""}
                  onChange={(e) => {
                    setCheckInStatus(null);
                    props.onQuickCheckInQueryChange?.(e.target.value);
                  }}
                  className="field w-full pr-3 pl-9"
                />
              </div>

              {checkInStatus ? (
                <p
                  role="status"
                  className={cn(
                    "rounded-lg border px-3 py-2 text-xs font-medium",
                    checkInStatus.ok
                      ? "border-[var(--color-success)]/35 bg-[var(--color-success)]/10 text-[var(--color-success-text)]"
                      : "border-[var(--color-warning)]/35 bg-[var(--color-warning)]/10 text-[var(--color-warning-text)]",
                  )}
                >
                  {checkInStatus.message}
                </p>
              ) : null}

              {props.quickCheckInMatches && props.quickCheckInMatches.length > 0 ? (
                <ul className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70">
                  {props.quickCheckInMatches.slice(0, 4).map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <Link
                          href={`/members/view?id=${m.id}`}
                          className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline"
                        >
                          {m.displayName}
                        </Link>
                        <p className="text-[11px] text-[var(--color-text-secondary)] tabular-nums">
                          {m.memberCode}
                          {m.phone ? ` · ${m.phone}` : ""} · Status:{" "}
                          <span className="capitalize text-[var(--color-text-primary)]">{m.derivedStatus}</span>
                        </p>
                      </div>
                      {props.onQuickCheckInSubmit ? (
                        <button
                          type="button"
                          disabled={checkInBusyId === m.id}
                          onClick={async () => {
                            setCheckInBusyId(m.id);
                            try {
                              const res = await props.onQuickCheckInSubmit!(m.id, m.displayName);
                              setCheckInStatus(res);
                            } finally {
                              setCheckInBusyId(null);
                            }
                          }}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-[var(--color-accent)] px-3 text-xs font-semibold text-[var(--color-accent-ink)] disabled:opacity-50"
                        >
                          <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{checkInBusyId === m.id ? "Checking in..." : "Check in"}</span>
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (props.quickCheckInQuery ?? "").trim().length >= 2 ? (
                <p className="text-xs text-[var(--color-text-secondary)]">
                  No matching member found in {props.branchName}.{" "}
                  <Link
                    href="/members/new"
                    className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2"
                  >
                    Enroll and pay
                  </Link>
                </p>
              ) : (
                <div className="grid gap-2.5 @xl:grid-cols-2">
                  <Link
                    href={props.todaySchedule[0] ? `/classes/view?id=${props.todaySchedule[0].id}` : "/classes"}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-3 py-2.5 text-xs transition-colors hover:border-[var(--color-border-strong)]"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">Next on schedule</p>
                      <p className="truncate font-semibold text-[var(--color-text-primary)]">
                        {props.todaySchedule[0]
                          ? `${props.todaySchedule[0].timeLabel} · ${props.todaySchedule[0].name}`
                          : "No classes scheduled today"}
                      </p>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                  </Link>
                  <Link
                    href={props.paymentIssuesCount > 0 ? "/billing" : "/renewals"}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-3 py-2.5 text-xs transition-colors hover:border-[var(--color-border-strong)]"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-[var(--color-text-secondary)]">Shift follow-ups</p>
                      <p className="truncate font-semibold text-[var(--color-text-primary)] tabular-nums">
                        {props.renewalsDueCount} renewals · {props.paymentIssuesCount} invoices open
                      </p>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                  </Link>
                </div>
              )}
            </div>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-[var(--color-border)] pt-3 @xl:grid-cols-4">
          {[
            { label: "Check-in desk", href: "/attendance", icon: Fingerprint },
            { label: "Payments", href: "/billing", icon: CreditCard },
            { label: "Classes", href: "/classes", icon: Calendar },
            ...(can("accounts.read")
              ? [{ label: "Staff accounts", href: "/accounts", icon: Users }]
              : [{ label: "Renewals Queue", href: "/renewals", icon: RefreshCw }]),
          ].map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.label}
                href={item.href}
                className="flex items-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-2 text-xs font-medium text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-accent-text)]"
              >
                <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </Card>

      <Card className="flex flex-col justify-between space-y-4">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
              <CardTitle>Desk instructions</CardTitle>
            </div>
            <span className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-text-secondary)] tabular-nums">
              {checklistReady ? `${onboardingDoneCount} / ${onboardingSteps.length} complete` : "Checking…"}
            </span>
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-bg-subtle)]" aria-hidden="true">
            <div
              className="h-full rounded-full bg-[var(--color-chart)] transition-all duration-300"
              style={{
                width: `${checklistReady ? Math.round((onboardingDoneCount / onboardingSteps.length) * 100) : 0}%`,
              }}
            />
          </div>

          <ul className="space-y-1.5 text-xs text-[var(--color-text-secondary)]">
            <li className="flex items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-2.5 py-1.5">
              <ClipboardCheck
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]"
                aria-hidden="true"
              />
              <span>
                <strong className="text-[var(--color-text-primary)]">Enrollments:</strong>{" "}
                <Link
                  href="/members/new"
                  className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2"
                >
                  Enroll and pay
                </Link>{" "}
                takes a new member, an existing member or an enquiry through plan and payment; nothing saves until you
                press Save.
              </span>
            </li>
            <li className="flex items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-2.5 py-1.5">
              <Fingerprint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
              <span>
                <strong className="text-[var(--color-text-primary)]">Overrides:</strong> Expired or frozen check-ins
                require a documented reason in{" "}
                <Link
                  href="/attendance"
                  className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2"
                >
                  Attendance
                </Link>
                .
              </span>
            </li>
            {can("accounts.read") && !demo ? (
              <li className="flex items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/50 px-2.5 py-1.5">
                <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                <span>
                  <strong className="text-[var(--color-text-primary)]">Multi-branch:</strong> Switch locations above;
                  manage staff access in{" "}
                  <Link
                    href="/accounts"
                    className="font-semibold text-[var(--color-accent-text)] underline underline-offset-2"
                  >
                    Staff Accounts
                  </Link>
                  .
                </span>
              </li>
            ) : null}
          </ul>
        </div>

        {!checklistReady ? (
          <p
            role="status"
            className="border-t border-[var(--color-border)] pt-2.5 text-xs text-[var(--color-text-secondary)]"
          >
            Checking the setup checklist…
          </p>
        ) : onboardingDoneCount < onboardingSteps.length ? (
          <div className="border-t border-[var(--color-border)] pt-2.5">
            <p className="mb-1.5 text-[11px] font-medium text-[var(--color-text-secondary)]">Branch setup checklist</p>
            <div className="flex flex-wrap gap-1.5">
              {onboardingSteps.map((step) => (
                <Link
                  key={step.label}
                  href={step.href}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors",
                    step.done
                      ? "border-[var(--color-success)]/30 bg-[var(--color-success)]/10 text-[var(--color-success-text)] line-through"
                      : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)] hover:border-[var(--color-accent)]/50",
                  )}
                >
                  {step.done ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <Circle className="h-3 w-3 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                  )}
                  <span>{step.label}</span>
                </Link>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 border-t border-[var(--color-border)] pt-2.5 text-xs font-medium text-[var(--color-success-text)]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Branch operational checklist complete</span>
          </div>
        )}
      </Card>
    </div>
  );
}
