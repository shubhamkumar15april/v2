"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { completeSetup, getSetupStatus } from "../api/auth";
import { RequiredMark } from "@/shared/ui/required-mark";

export default function SetupScreen() {
  const router = useRouter();
  const demo = isDemoMode();
  const { apiFetch } = useSession();

  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [setupToken, setSetupToken] = useState("");
  const [branchName, setBranchName] = useState("Forge Flagship");
  const [timeZone, setTimeZone] = useState("Asia/Kolkata");
  const [currency, setCurrency] = useState("INR");
  const [defaultCountryCode, setDefaultCountryCode] = useState("+91");
  const [fyStartMonth, setFyStartMonth] = useState(4);
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo) return;
    let active = true;
    void getSetupStatus()
      .then((status) => {
        if (active) setInitialized(Boolean(status.initialized));
      })
      .catch(() => {
        if (active) setStatusError("Unable to check server setup status. Verify the Forge server is running.");
      });
    return () => {
      active = false;
    };
  }, [demo]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await completeSetup(apiFetch, {
        setupToken: setupToken.trim(),
        branch: {
          name: branchName.trim(),
          timeZone: timeZone.trim(),
          currency: currency.trim().toUpperCase(),
          defaultCountryCode: defaultCountryCode.trim(),
          financialYearStartMonth: Number(fyStartMonth),
        },
        owner: {
          displayName: ownerName.trim(),
          email: ownerEmail.trim(),
          password: ownerPassword,
        },
      });
      router.push("/login");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to complete initial setup.");
    } finally {
      setSubmitting(false);
    }
  };

  if (demo) {
    return (
      <div className="mx-auto w-full max-w-xl">
        <Card className="space-y-3">
          <CardTitle>First-run setup</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Initial setup only applies when running against a live Forge API in Server Mode.
          </p>
          <Button asChild allowOffline>
            <Link href="/overview">Return to Demo Overview</Link>
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      <PageHeader
        title="Initial Forge setup"
        subtitle="Configure your gym branch, local timezone, currency, and primary Owner account"
      />

      {statusError ? (
        <Card className="space-y-3">
          <p role="alert" className="text-sm font-medium text-[var(--color-danger-text)]">
            {statusError}
          </p>
          <Button asChild variant="secondary" allowOffline>
            <Link href="/login">Back to Sign in</Link>
          </Button>
        </Card>
      ) : initialized === null ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Checking deployment initialization status...</p>
        </Card>
      ) : initialized ? (
        <Card className="space-y-3">
          <CardTitle>Forge is already initialized</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">
            First-run setup has already completed for this deployment.
          </p>
          <Button asChild allowOffline>
            <Link href="/login">Go to Sign in</Link>
          </Button>
        </Card>
      ) : (
        <Card>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="setup-token" className="mb-1 block text-sm font-medium">
                One-time setup token
                <RequiredMark />
              </label>
              <input
                id="setup-token"
                required
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm font-mono"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="branch-name" className="mb-1 block text-sm font-medium">
                  Branch name
                  <RequiredMark />
                </label>
                <input
                  id="branch-name"
                  required
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="branch-tz" className="mb-1 block text-sm font-medium">
                  IANA Time zone
                  <RequiredMark />
                </label>
                <input
                  id="branch-tz"
                  required
                  value={timeZone}
                  onChange={(e) => setTimeZone(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="branch-currency" className="mb-1 block text-sm font-medium">
                  Currency
                </label>
                <input
                  id="branch-currency"
                  required
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 font-mono text-sm uppercase"
                />
              </div>
              <div>
                <label htmlFor="branch-cc" className="mb-1 block text-sm font-medium">
                  Default country code
                </label>
                <input
                  id="branch-cc"
                  required
                  value={defaultCountryCode}
                  onChange={(e) => setDefaultCountryCode(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="branch-fy" className="mb-1 block text-sm font-medium">
                  FY start month
                </label>
                <select
                  id="branch-fy"
                  value={fyStartMonth}
                  onChange={(e) => setFyStartMonth(Number(e.target.value))}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                >
                  {[
                    "January",
                    "February",
                    "March",
                    "April",
                    "May",
                    "June",
                    "July",
                    "August",
                    "September",
                    "October",
                    "November",
                    "December",
                  ].map((m, idx) => (
                    <option key={m} value={idx + 1}>
                      {idx + 1} — {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="owner-name" className="mb-1 block text-sm font-medium">
                  Owner display name
                  <RequiredMark />
                </label>
                <input
                  id="owner-name"
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="owner-email" className="mb-1 block text-sm font-medium">
                  Owner email
                  <RequiredMark />
                </label>
                <input
                  id="owner-email"
                  type="email"
                  required
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="owner-password" className="mb-1 block text-sm font-medium">
                Owner password (minimum 12 characters, required)
              </label>
              <div className="relative">
                <input
                  id="owner-password"
                  type={showPassword ? "text" : "password"}
                  minLength={12}
                  required
                  value={ownerPassword}
                  onChange={(e) => setOwnerPassword(e.target.value)}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border)] py-2 pr-16 pl-3 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute top-1/2 right-1.5 inline-flex h-8 -translate-y-1/2 items-center rounded px-2 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-xs font-medium text-[var(--color-danger-text)]"
              >
                {error}
              </p>
            ) : null}

            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Initializing branch..." : "Initialize Forge"}
            </Button>

            <p className="text-center text-xs text-[var(--color-text-secondary)]">
              Already configured?{" "}
              <Link href="/login" className="font-semibold text-[var(--color-accent-text)] hover:underline">
                Go to Sign in
              </Link>
            </p>
          </form>
        </Card>
      )}
    </div>
  );
}
