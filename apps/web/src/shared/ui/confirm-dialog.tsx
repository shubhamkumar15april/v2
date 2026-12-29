"use client";

import React, { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "./button";
import { useReturnFocus } from "./return-focus";

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  consequence,
  confirmLabel,
  onConfirm,
  destructive = true,
  loading = false,
  confirmDisabled = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  consequence: string;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
  destructive?: boolean;
  loading?: boolean;
  /** Holds the confirm button until what the action needs (such as a reason) has been entered. */
  confirmDisabled?: boolean;
  children?: React.ReactNode;
}) {
  const returnFocus = useReturnFocus();
  const [submitting, setSubmitting] = useState(false);
  const isBusy = loading || submitting;

  const handleConfirm = async () => {
    if (isBusy || confirmDisabled) return;
    setSubmitting(true);
    try {
      await onConfirm();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isBusy) onOpenChange(nextOpen);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
        <Dialog.Content
          {...returnFocus}
          className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100vh-2rem)] w-[92vw] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[var(--color-border)] glass-popover p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <AlertTriangle
                className={
                  destructive
                    ? "h-5 w-5 shrink-0 text-[var(--color-danger)]"
                    : "h-5 w-5 shrink-0 text-[var(--color-warning)]"
                }
                aria-hidden="true"
              />
              <Dialog.Title className="font-display text-base font-semibold text-[var(--color-text-primary)]">
                {title}
              </Dialog.Title>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                disabled={isBusy}
                aria-label="Close confirmation dialog"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="mt-2 text-sm text-[var(--color-text-secondary)]">
            {description}
          </Dialog.Description>
          <p className="mt-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs font-medium text-[var(--color-text-primary)]">
            {consequence}
          </p>
          {children ? <div className="mt-3">{children}</div> : null}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Dialog.Close asChild>
              <Button type="button" variant="secondary" disabled={isBusy}>
                Keep unchanged
              </Button>
            </Dialog.Close>
            <Button
              type="button"
              variant={destructive ? "danger" : "primary"}
              loading={isBusy}
              disabled={confirmDisabled}
              onClick={() => void handleConfirm()}
            >
              {confirmLabel}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
