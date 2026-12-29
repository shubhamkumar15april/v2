"use client";

import { canFrom, startsInPortal } from "@/shared/auth/access";
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, HelpCircle, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { Notice } from "@/shared/ui/notice";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { EmailCodeForm } from "../components/email-code-form";
import { answerMfaChallenge, getServerState, login, type LoginResult } from "../api/auth";

function resolvePostLoginPath(permissions: readonly string[], mustChange: boolean): string {
  if (mustChange) return "/my-account";
  return startsInPortal(canFrom(permissions)) ? "/portal" : "/overview";
}

export default function LoginScreen() {
  const router = useRouter();
  const { loading, authenticated, mustChangePassword, user, refreshSession, setCsrfToken, apiFetch } = useSession();
  const redirectingRef = useRef(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The server can send codes by email. */
  const [emailCodes, setEmailCodes] = useState(false);
  const [way, setWay] = useState<"password" | "sign-in" | "recovery">("password");
  const [notice, setNotice] = useState<string | null>(null);
  const demo = isDemoMode();

  useEffect(() => {
    if (demo || loading || !authenticated || !user || mfaChallengeToken || redirectingRef.current) return;
    redirectingRef.current = true;
    router.replace(resolvePostLoginPath(user.permissions, mustChangePassword));
  }, [authenticated, loading, demo, mfaChallengeToken, mustChangePassword, router, user]);

  useEffect(() => {
    if (demo) return;
    let active = true;
    void getServerState()
      .then(({ initialized, emailCodes: codes }) => {
        if (!active) return;
        if (!initialized) setSetupRequired(true);
        setEmailCodes(codes);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [demo]);

  const finishAuthenticatedRedirect = async (
    permissions: readonly string[],
    mustChange: boolean,
    csrfToken?: string,
  ) => {
    redirectingRef.current = true;
    if (csrfToken) setCsrfToken(csrfToken);
    await refreshSession();
    router.replace(resolvePostLoginPath(permissions, mustChange));
  };

  /** After the password or the email code: the authenticator step when it is on, else straight in. */
  const continueSignIn = async (data: LoginResult) => {
    if (data.csrfToken) setCsrfToken(data.csrfToken);
    if (data.mfaRequired && data.mfaChallengeToken) {
      setWay("password");
      setMfaChallengeToken(data.mfaChallengeToken);
    } else if (data.user) {
      await finishAuthenticatedRedirect(data.user.permissions, data.mustChangePassword, data.csrfToken);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (demo) {
      router.push("/overview");
      return;
    }

    setSubmitting(true);
    try {
      await continueSignIn(await login(apiFetch, email.trim(), password));
    } catch (err) {
      if (err instanceof ApiProblemError) {
        setError(err.message);
      } else {
        setError("Unable to reach Forge server. Verify the Forge server is running.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaChallenge = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!mfaChallengeToken) return;
    setError(null);
    setSubmitting(true);
    try {
      const data = await answerMfaChallenge(apiFetch, {
        challengeToken: mfaChallengeToken,
        code: useRecovery ? null : mfaCode.trim(),
        recoveryCode: useRecovery ? recoveryCode.trim() : null,
      });
      await finishAuthenticatedRedirect(data.user.permissions, data.mustChangePassword, data.csrfToken);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Invalid two-factor authentication code.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!demo && loading) {
    return (
      <div className="mx-auto w-full max-w-md rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-6 text-center text-sm text-[var(--color-text-secondary)]">
        Checking active session...
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-md space-y-5">
      <div className="space-y-1 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
          <Lock className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--color-text-primary)] sm:text-3xl">
          Sign in
        </h1>
        <p className="text-sm text-[var(--color-text-secondary)]">
          Authenticate with your Forge staff or member account
        </p>
      </div>

      {setupRequired ? (
        <div
          role="status"
          className="rounded-xl border border-[var(--color-info)]/35 bg-[var(--color-info-bg)] p-4 text-sm text-[var(--color-info-text)]"
        >
          <p className="font-semibold">First-run setup is required.</p>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
            No branch has been configured yet. Initialize Forge with your one-time setup token.
          </p>
          <Link
            href="/setup"
            className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-[var(--color-accent)] px-3.5 py-2 text-xs font-semibold text-[var(--color-accent-ink)]"
          >
            Go to initial setup
          </Link>
        </div>
      ) : null}

      <Card className="space-y-4 p-6">
        {mfaChallengeToken ? <CardTitle>Two-factor verification</CardTitle> : null}

        {!mfaChallengeToken && way !== "password" ? (
          <EmailCodeForm
            key={way}
            purpose={way}
            email={email}
            onSignedIn={continueSignIn}
            onRecovered={(address) => {
              setEmail(address);
              setPassword("");
              setNotice("Your password was changed and your other sessions were signed out. Sign in with the new one.");
              setWay("password");
            }}
            onBack={() => setWay("password")}
          />
        ) : !mfaChallengeToken ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            {!demo ? (
              <>
                <div>
                  <label
                    htmlFor="login-email"
                    className="mb-1.5 block text-xs font-medium text-[var(--color-text-secondary)]"
                  >
                    Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="name@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="field w-full"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="mb-1.5 block text-xs font-medium text-[var(--color-text-secondary)]"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      required
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="field w-full pr-11 pl-3"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? "Hide characters" : "Reveal characters"}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute top-1/2 right-1 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 text-xs text-[var(--color-text-secondary)]">
                Running in local Demo Mode with fictional gym data. No sign-in credentials are required.
              </p>
            )}

            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
              >
                {error}
              </p>
            ) : null}

            <Notice tone="success">{notice}</Notice>

            <Button type="submit" allowOffline={demo} disabled={submitting} className="w-full">
              {submitting ? "Signing in..." : demo ? "Open Demo Overview" : "Sign in"}
            </Button>
          </form>
        ) : (
          <form onSubmit={handleMfaChallenge} className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
              <span>Enter the 6-digit code from your authenticator app or use a one-time recovery code.</span>
            </div>

            {!useRecovery ? (
              <div>
                <label
                  htmlFor="mfa-code"
                  className="mb-1.5 block text-xs font-medium text-[var(--color-text-secondary)]"
                >
                  Authenticator code (6 digits)
                </label>
                <input
                  id="mfa-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="123456"
                  className="field w-full tracking-widest"
                />
              </div>
            ) : (
              <div>
                <label
                  htmlFor="mfa-recovery"
                  className="mb-1.5 block text-xs font-medium text-[var(--color-text-secondary)]"
                >
                  Single-use recovery code
                </label>
                <input
                  id="mfa-recovery"
                  type="text"
                  required
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value)}
                  placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
                  className="field w-full"
                />
              </div>
            )}

            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
              >
                {error}
              </p>
            ) : null}

            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Verifying..." : "Verify & complete sign-in"}
            </Button>

            <div className="flex items-center justify-between pt-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setUseRecovery((v) => !v);
                  setError(null);
                }}
                className="font-medium text-[var(--color-accent-text)] hover:underline"
              >
                {useRecovery ? "Use authenticator app code" : "Use a recovery code instead"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMfaChallengeToken(null);
                  setMfaCode("");
                  setRecoveryCode("");
                  setError(null);
                }}
                className="text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              >
                Back to password
              </button>
            </div>
          </form>
        )}

        {!demo && emailCodes && way === "password" && !mfaChallengeToken ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-[var(--color-border)] pt-3 text-xs font-medium text-[var(--color-accent-text)]">
            {(
              [
                ["recovery", "Forgot password?"],
                ["sign-in", "Sign in with an email code"],
              ] as const
            ).map(([next, label]) => (
              <button
                key={next}
                type="button"
                className="inline-flex min-h-11 items-center hover:underline"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setWay(next);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
        {!demo && !emailCodes ? (
          <div className="border-t border-[var(--color-border)] pt-3">
            <button
              type="button"
              aria-expanded={showForgotHelp}
              onClick={() => setShowForgotHelp((v) => !v)}
              className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-[var(--color-accent-text)] hover:underline"
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Forgot password?</span>
            </button>

            {showForgotHelp ? (
              <div className="mt-2 space-y-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 text-xs text-[var(--color-text-secondary)]">
                <p className="flex items-center gap-1.5 font-semibold text-[var(--color-text-primary)]">
                  <KeyRound className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
                  <span>Password recovery</span>
                </p>
                <p>
                  Contact your gym Owner or Manager to issue a temporary password reset, or reach out to your workspace
                  administrator.
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
