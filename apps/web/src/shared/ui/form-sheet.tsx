"use client";

import React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Notice } from "./notice";
import { useReturnFocus } from "./return-focus";

/**
 * The one place a list page asks for something new. The page shows its list at full width and one main button; the
 * button opens the form here, beside the list on wide screens and over it on phones. The screen owns the field values,
 * so a half-filled form is still there after closing it. A refused save is shown inside, next to the fields.
 */
export function FormSheet({
  open,
  onOpenChange,
  title,
  description,
  error,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  const returnFocus = useReturnFocus({ startInField: true });
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
        <Dialog.Content
          {...returnFocus}
          {...(description ? {} : { "aria-describedby": undefined })}
          className="form-sheet glass-popover fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-2xl border border-[var(--color-border)] sm:inset-y-3 sm:right-3 sm:left-auto sm:max-h-none sm:w-[30rem] sm:rounded-2xl"
        >
          <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] py-4 pr-3 pl-5">
            <div className="min-w-0 pt-1.5">
              <Dialog.Title className="font-display text-lg leading-tight font-semibold text-[var(--color-text-primary)]">
                {title}
              </Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-1 text-sm text-[var(--color-text-secondary)]">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] sm:h-9 sm:w-9"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <div className="@container min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <Notice tone="error">{error}</Notice>
            {children}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
