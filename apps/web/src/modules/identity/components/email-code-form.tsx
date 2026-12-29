"use client";

import React, { useState } from "react";
import { useSession } from "@/shared/auth/session-context";
import { Button } from "@/shared/ui/button";
import { CardTitle } from "@/shared/ui/card";
import { Notice, fieldClass } from "@/shared/ui/notice";
import { checkSignInCode, recoverPassword, requestEmailCode, type LoginResult } from "../api/auth";

const TEXT = {
  "sign-in": {
    title: "Sign in with an email code",
    intro: "For accounts whose email address is verified.",
    submit: "Sign in",
  },
  recovery: {
    title: "Choose a new password",
    intro: "We send a code to your email address. You then choose a new password and sign in with it.",
    submit: "Save the new password",
  },
} as const;

/** Signing in, or choosing a new password, with a code sent by email. */
export function EmailCodeForm({
  purpose,
  email: typedEmail,
  onSignedIn,
  onRecovered,
  onBack,
}: {
  purpose: keyof typeof TEXT;
  email: string;
  onSignedIn: (result: LoginResult) => Promise<void>;
  onRecovered: (email: string) => void;
  onBack: () => void;
}) {
  const { apiFetch } = useSession();
  const [email, setEmail] = useState(typedEmail);
  const [asked, setAsked] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = TEXT[purpose];

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!asked) {
        await requestEmailCode(apiFetch, purpose, email.trim());
        setAsked(true);
      } else if (purpose === "sign-in") {
        await onSignedIn(await checkSignInCode(apiFetch, email.trim(), code));
      } else {
        await recoverPassword(apiFetch, { email: email.trim(), code, newPassword: password });
        onRecovered(email.trim());
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      <div className="space-y-1">
        <CardTitle>{text.title}</CardTitle>
        <p className="text-xs text-[var(--color-text-secondary)]">{text.intro}</p>
      </div>
      <div>
        <label htmlFor="code-email" className="mb-1.5 block text-xs font-medium text-[var(--color-text-secondary)]">
          Email
        </label>
        <input
          id="code-email"
          type="email"
          required
          autoComplete="email"
          readOnly={asked}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={fieldClass}
        />
      </div>
      {asked ? (
        <>
          {/* The server never says whether the address has an account, so neither does this. */}
          <p role="status" className="text-xs text-[var(--color-text-secondary)]">
            If this address can use a code, one is on its way. It can take a minute; look in spam too.
          </p>
          <div>
            <label htmlFor="email-code" className="mb-1.5 block text-xs font-medium text-[var(--color-text-secondary)]">
              Code from the email
            </label>
            <input
              id="email-code"
              required
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className={`${fieldClass} tracking-widest`}
            />
          </div>
          {purpose === "recovery" ? (
            <div>
              <label
                htmlFor="recovery-password"
                className="mb-1.5 block text-xs font-medium text-[var(--color-text-secondary)]"
              >
                New password (at least 12 characters)
              </label>
              <input
                id="recovery-password"
                type="password"
                required
                minLength={12}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass}
              />
            </div>
          ) : null}
        </>
      ) : null}
      <Notice tone="error">{error}</Notice>
      <Button type="submit" loading={busy} className="w-full">
        {asked ? text.submit : "Send me a code"}
      </Button>
      <div className="flex items-center justify-between text-xs">
        {asked ? (
          <button
            type="button"
            className="min-h-11 font-medium text-[var(--color-accent-text)] hover:underline"
            onClick={() => {
              setAsked(false);
              setCode("");
              setError(null);
            }}
          >
            Send another code
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={onBack}
          className="min-h-11 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
        >
          Back to password
        </button>
      </div>
    </form>
  );
}
