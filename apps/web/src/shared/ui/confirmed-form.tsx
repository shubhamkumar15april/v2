"use client";

import React, { useState } from "react";
import { Button } from "@/shared/ui/button";
import { FormSheet } from "@/shared/ui/form-sheet";
import { OwnerStepUpFields, ownerStepUp, type OwnerStepUpInput } from "@/shared/ui/owner-step-up-fields";

/** A form beside the list that the signed-in person confirms with their own password. */
export function ConfirmedForm({
  idPrefix,
  title,
  description,
  submitLabel,
  danger = false,
  disabled = false,
  onClose,
  onSubmit,
  children,
}: {
  idPrefix: string;
  title: string;
  description?: string;
  submitLabel: string;
  danger?: boolean;
  disabled?: boolean;
  onClose: () => void;
  /** Throws to keep the form open with the message. */
  onSubmit: (stepUp: OwnerStepUpInput) => Promise<void>;
  children?: React.ReactNode;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(ownerStepUp(password, code));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That could not be saved. Try again.");
    } finally {
      setPassword("");
      setCode("");
      setBusy(false);
    }
  };

  return (
    <FormSheet open onOpenChange={(open) => !open && onClose()} title={title} description={description} error={error}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        {children}
        <OwnerStepUpFields
          idPrefix={idPrefix}
          passwordLabel="Your current password"
          password={password}
          totp={code}
          onPasswordChange={setPassword}
          onTotpChange={setCode}
          disabled={busy}
        />
        <Button
          type="submit"
          variant={danger ? "danger" : "primary"}
          loading={busy}
          disabled={disabled || !password}
          className="w-full"
        >
          {submitLabel}
        </Button>
      </form>
    </FormSheet>
  );
}
