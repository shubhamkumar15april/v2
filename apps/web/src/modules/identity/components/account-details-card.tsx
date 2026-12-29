"use client";

import React, { useState } from "react";
import { useSession } from "@/shared/auth/session-context";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { Notice, fieldClass } from "@/shared/ui/notice";
import { RecordFieldsForm } from "@/shared/ui/record-fields-form";
import { StatusBadge } from "@/shared/ui/status-badge";
import { confirmEmail, renameMyself, sendVerificationCode, type Account } from "../api/account";

/** Proves the email address with a code sent to it. */
function VerifyEmail({ onVerified }: { onVerified: () => Promise<void> }) {
  const { apiFetch } = useSession();
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const send = () =>
    run(async () => {
      await sendVerificationCode(apiFetch);
      setSent(true);
    });
  return (
    <div className="space-y-3">
      <Notice tone="error">{error}</Notice>
      {sent ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await confirmEmail(apiFetch, code);
              await onVerified();
            });
          }}
        >
          <div>
            <label htmlFor="verify-email-code" className="mb-1 block text-xs font-medium">
              Code from the email
            </label>
            <input
              id="verify-email-code"
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className={fieldClass}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={busy} disabled={!code.trim()}>
              Confirm email
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void send()}>
              Send another code
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" variant="secondary" size="sm" loading={busy} onClick={() => void send()}>
          Send me a code
        </Button>
      )}
    </div>
  );
}

export function AccountDetailsCard({ account, onSaved }: { account: Account; onSaved: () => Promise<void> }) {
  const { apiFetch } = useSession();
  const [editing, setEditing] = useState(false);
  return (
    <Card className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <CardTitle>{account.displayName}</CardTitle>
          <p className="truncate text-sm text-[var(--color-text-secondary)]">{account.email}</p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(!editing)}>
          {editing ? "Cancel" : "Change name"}
        </Button>
      </div>
      {editing ? (
        <RecordFieldsForm
          name="Change your name"
          fields={[{ key: "displayName", label: "Your name", value: account.displayName, required: true }]}
          saveLabel="Save name"
          onSave={async ({ displayName }) => {
            try {
              await renameMyself(apiFetch, account.version, displayName);
              await onSaved();
              setEditing(false);
              return null;
            } catch (cause) {
              return cause instanceof Error ? cause.message : "Your name could not be saved.";
            }
          }}
        />
      ) : null}

      <div className="space-y-2 border-t border-[var(--color-border)] pt-4">
        <h3 className="text-xs font-semibold text-[var(--color-text-secondary)]">Your roles</h3>
        <ul className="space-y-1 text-sm">
          {account.roles.map((role) => (
            <li key={`${role.role}:${role.branchName ?? ""}`}>
              {role.roleName}
              <span className="text-[var(--color-text-secondary)]"> · {role.branchName ?? "All branches"}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-3 border-t border-[var(--color-border)] pt-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--color-text-secondary)]">Email address</h3>
          <StatusBadge
            tone={account.emailVerifiedAt ? "active" : "warning"}
            label={account.emailVerifiedAt ? "Verified" : "Not verified"}
          />
        </div>
        {account.emailVerifiedAt ? null : account.emailCodes ? (
          <>
            <p className="text-xs text-[var(--color-text-secondary)]">
              A verified address lets you sign in with an email code and choose a new password yourself.
            </p>
            <VerifyEmail onVerified={onSaved} />
          </>
        ) : (
          <p className="text-xs text-[var(--color-text-secondary)]">
            Your gym has not set up email yet, so no code can be sent.
          </p>
        )}
      </div>
    </Card>
  );
}
