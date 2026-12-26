"use client";

import React, { useState } from "react";
import { Button } from "./button";
import { Card, CardTitle } from "./card";
import { OwnerStepUpFields, ownerStepUp, type OwnerStepUpInput } from "./owner-step-up-fields";

/**
 * One sensitive action the signed-in person confirms with their own password (and authenticator, when MFA is on).
 * The password lives only here and is cleared after every attempt.
 */
export function StepUpPanel({
  idPrefix,
  title,
  description,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  idPrefix: string;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: (stepUp: OwnerStepUpInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    try {
      await onConfirm(ownerStepUp(password, code));
    } finally {
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>{title}</CardTitle>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p className="text-xs text-[var(--color-text-secondary)]">{description}</p>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <OwnerStepUpFields
          idPrefix={idPrefix}
          passwordLabel="Your current password"
          password={password}
          totp={code}
          onPasswordChange={setPassword}
          onTotpChange={setCode}
          disabled={busy}
        />
        <Button type="submit" variant="danger" loading={busy} disabled={!password}>
          {confirmLabel}
        </Button>
      </form>
    </Card>
  );
}
