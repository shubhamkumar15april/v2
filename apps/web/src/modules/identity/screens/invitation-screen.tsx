"use client";

import React, { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { isDemoMode } from "@/shared/config/mode";
import { useSession } from "@/shared/auth/session-context";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { Notice, fieldClass } from "@/shared/ui/notice";
import { acceptInvitation, lookUpInvitation, sendInvitationCode, type OpenInvitation } from "../api/invitations";

/** The secret is the part after the #, which a browser never sends to a server. */
const readToken = () => window.location.hash.slice(1);
const onHashChange = (listener: () => void) => {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
};

/** Somebody new first asks for a code at the invited address, then chooses a password with it. */
function AcceptForm({ invitation, token }: { invitation: OpenInvitation; token: string }) {
  const { apiFetch } = useSession();
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [displayName, setDisplayName] = useState(invitation.displayName);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (done)
    return (
      <div className="space-y-4">
        <Notice tone="success">You have joined {invitation.organizationName}. Sign in to start.</Notice>
        <Button asChild className="w-full">
          <Link href="/login">Go to sign in</Link>
        </Button>
      </div>
    );

  const heading = (
    <div className="space-y-1">
      <CardTitle>Join {invitation.organizationName}</CardTitle>
      <p className="text-sm text-[var(--color-text-secondary)]">
        As {invitation.roleName}, {invitation.branchName ?? "in every branch"}. For {invitation.email}.
      </p>
    </div>
  );
  if (!invitation.hasAccount && !invitation.emailCodes)
    return (
      <div className="space-y-4">
        {heading}
        <p role="alert" className="text-sm">
          New people cannot join with a link yet, because email codes are not set up. Ask the person who invited you for
          a login instead.
        </p>
      </div>
    );

  const needsCode = !invitation.hasAccount && !codeSent;
  const sendCode = async () => {
    setBusy(true);
    setError(null);
    try {
      await sendInvitationCode(apiFetch, token);
      setCode("");
      setCodeSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The code could not be sent. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (needsCode) return sendCode();
    setBusy(true);
    setError(null);
    try {
      await acceptInvitation(apiFetch, {
        token,
        password,
        ...(invitation.hasAccount ? {} : { displayName: displayName.trim(), code }),
      });
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The invitation could not be accepted. Try again.");
    } finally {
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      {heading}
      {needsCode ? (
        <p className="text-sm text-[var(--color-text-secondary)]">
          We send a code to {invitation.email} to check that the address is yours. You then choose your password.
        </p>
      ) : invitation.hasAccount ? (
        <p className="text-xs text-[var(--color-text-secondary)]">
          You already have an account with this email address. Enter its password to accept.
        </p>
      ) : (
        <>
          <p role="status" className="text-xs text-[var(--color-text-secondary)]">
            A code is on its way to {invitation.email}. It can take a minute; look in spam too.
          </p>
          <div>
            <label htmlFor="join-code" className="mb-1.5 block text-xs font-medium text-[var(--color-text-secondary)]">
              Code from the email
            </label>
            <input
              id="join-code"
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
          <div>
            <label htmlFor="join-name" className="mb-1.5 block text-xs font-medium text-[var(--color-text-secondary)]">
              Your name
            </label>
            <input
              id="join-name"
              required
              maxLength={200}
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className={fieldClass}
            />
          </div>
        </>
      )}
      {needsCode ? null : (
        <div>
          <label
            htmlFor="join-password"
            className="mb-1.5 block text-xs font-medium text-[var(--color-text-secondary)]"
          >
            {invitation.hasAccount ? "Your password" : "Choose a password (at least 12 characters)"}
          </label>
          <input
            id="join-password"
            type="password"
            required
            minLength={invitation.hasAccount ? undefined : 12}
            autoComplete={invitation.hasAccount ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={fieldClass}
          />
        </div>
      )}
      <Notice tone="error">{error}</Notice>
      <Button type="submit" loading={busy} className="w-full">
        {needsCode ? "Send me a code" : "Accept the invitation"}
      </Button>
      {codeSent ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void sendCode()}
          className="min-h-11 text-xs font-medium text-[var(--color-accent-text)] hover:underline"
        >
          Send another code
        </button>
      ) : null}
    </form>
  );
}

/** Shows what the invitation is for. The shared reads need a session, and there is none here. */
function OpenLink({ token }: { token: string }) {
  const { apiFetch } = useSession();
  const [invitation, setInvitation] = useState<OpenInvitation | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    lookUpInvitation(apiFetch, token).then(
      (found) => active && setInvitation(found),
      (cause: unknown) =>
        active && setError(cause instanceof Error ? cause.message : "This invitation could not be opened."),
    );
    return () => {
      active = false;
    };
  }, [apiFetch, token]);

  if (invitation) return <AcceptForm invitation={invitation} token={token} />;
  return error ? (
    <Notice tone="error">{error}</Notice>
  ) : (
    <p role="status" className="text-sm text-[var(--color-text-secondary)]">
      Opening the invitation…
    </p>
  );
}

/** Where an invitation link leads: shows what it is for, then creates the account or adds the role to an existing one. */
export default function InvitationScreen() {
  const demo = isDemoMode();
  const token = useSyncExternalStore(onHashChange, readToken, () => null);
  return (
    <div className="mx-auto w-full max-w-md space-y-5">
      <h1 className="text-center font-display text-2xl font-bold tracking-tight sm:text-3xl">Invitation</h1>
      <Card className="p-6">
        {demo ? (
          <p className="text-sm text-[var(--color-text-secondary)]">The demo has no invitations to accept.</p>
        ) : token === "" ? (
          <p role="alert" className="text-sm">
            This link is not complete. Open the whole link you were sent, or ask for a new one.
          </p>
        ) : token ? (
          <OpenLink key={token} token={token} />
        ) : null}
      </Card>
    </div>
  );
}
