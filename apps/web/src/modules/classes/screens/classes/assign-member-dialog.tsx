"use client";

import React, { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { MemberCombobox } from "@/modules/members";
import { formatDateTime } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { Button } from "@/shared/ui/button";
import { Notice } from "@/shared/ui/notice";
import type { ClassDisplayItem } from "./shared";
import { useReturnFocus } from "@/shared/ui/return-focus";

/** Gives a member a seat in one class, or a place on its waitlist when it is full. */
export function AssignMemberDialog({
  cls,
  onBook,
  onClose,
}: {
  cls: ClassDisplayItem;
  /** Answers with what went wrong; null closes the dialog. */
  onBook: (memberId: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const returnFocus = useReturnFocus();
  const timeZone = useBranchTimeZone();
  const [memberId, setMemberId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const full = cls.bookedCount >= cls.capacity;

  return (
    <Dialog.Root open onOpenChange={(open) => (open || busy ? undefined : onClose())}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
        {/* Not a scrolling box: the member list opens over its edge. */}
        <Dialog.Content
          {...returnFocus}
          className="glass-popover fixed top-[15vh] left-1/2 z-50 w-[92vw] max-w-md -translate-x-1/2 rounded-2xl border border-[var(--color-border)] p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <Dialog.Title className="font-display text-base font-semibold text-[var(--color-text-primary)]">
                Add a member to {cls.name}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-[var(--color-text-secondary)]">
                {formatDateTime(cls.startsAt, timeZone)} ·{" "}
                {full
                  ? "The class is full, so the member joins the waitlist."
                  : `${cls.capacity - cls.bookedCount} places left.`}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="rounded-lg p-1.5 text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <form
            className="mt-4 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!memberId) return;
              setBusy(true);
              setError(null);
              const problem = await onBook(memberId);
              if (!problem) return;
              setError(problem);
              setBusy(false);
            }}
          >
            <MemberCombobox id="assign-member" label="Member" value={memberId} onChange={setMemberId} />
            {error ? <Notice tone="error">{error}</Notice> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={busy} disabled={!memberId}>
                {full ? "Add to waitlist" : "Book seat"}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
