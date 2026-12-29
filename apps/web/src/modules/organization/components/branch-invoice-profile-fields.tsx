"use client";

// Settings › Branch & policies: the address printed on invoices and the UPI ID the desk's payment QR pays.
// Owners edit these; the server applies the same limits and the "Invalid UPI ID." rule (PATCH /settings).
import React, { useState } from "react";
import { Button } from "@/shared/ui/button";
import { useDemoStore } from "@/demo/demo-store";
import { isUpiVpa } from "@/shared/lib/upi-vpa";

export interface BranchInvoiceProfile {
  address: string;
  upiVpa: string;
  upiPayeeName: string;
}

/** Form values from a branch read (null fields become empty inputs). */
export function invoiceProfileFrom(
  branch: { address?: string | null; upiVpa?: string | null; upiPayeeName?: string | null } | null | undefined,
): BranchInvoiceProfile {
  return {
    address: branch?.address ?? "",
    upiVpa: branch?.upiVpa ?? "",
    upiPayeeName: branch?.upiPayeeName ?? "",
  };
}

/** The UPI ID problem to show under the field, or null. An empty UPI ID is allowed: it turns the QR off. */
export function upiVpaError(value: string): string | null {
  const vpa = value.trim();
  return vpa && !isUpiVpa(vpa) ? "Invalid UPI ID." : null;
}

/** Whether saving the form would change who UPI payments go to, which takes the Owner's password. */
export function upiPayeeChanged(
  saved: { upiVpa?: string | null; upiPayeeName?: string | null },
  form: BranchInvoiceProfile,
): boolean {
  return form.upiVpa.trim() !== (saved.upiVpa ?? "") || form.upiPayeeName.trim() !== (saved.upiPayeeName ?? "");
}

/** The section's anchor: payment screens link here when no UPI ID is set. */
export const INVOICE_PROFILE_ANCHOR = "invoice-payments";

const inputClass = "field w-full";

export function BranchInvoiceProfileFields({
  value,
  onChange,
  disabled,
  idPrefix = "set",
}: {
  value: BranchInvoiceProfile;
  onChange: (next: BranchInvoiceProfile) => void;
  disabled?: boolean;
  idPrefix?: string;
}) {
  const vpaError = upiVpaError(value.upiVpa);
  return (
    <fieldset
      id={INVOICE_PROFILE_ANCHOR}
      className="scroll-mt-24 space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-4"
    >
      <legend className="sr-only">Invoices &amp; UPI payments</legend>
      <div>
        <p className="text-xs font-semibold text-[var(--color-text-primary)]">Invoices &amp; UPI payments</p>
        <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
          The address prints on invoices. With a UPI ID set, payment screens show a QR for the exact amount due;
          scanning records nothing, so staff still confirm each payment as UPI.
        </p>
      </div>
      <div>
        <label htmlFor={`${idPrefix}-address`} className="mb-1 block text-xs font-medium">
          Address on invoices
        </label>
        <textarea
          id={`${idPrefix}-address`}
          rows={2}
          maxLength={500}
          value={value.address}
          onChange={(e) => onChange({ ...value, address: e.target.value })}
          disabled={disabled}
          className={inputClass}
        />
      </div>
      <div className="grid gap-3 @xl:grid-cols-2">
        <div>
          <label htmlFor={`${idPrefix}-upi-vpa`} className="mb-1 block text-xs font-medium">
            UPI ID (VPA)
          </label>
          <input
            id={`${idPrefix}-upi-vpa`}
            maxLength={255}
            placeholder="yourgym@okbank"
            autoComplete="off"
            spellCheck={false}
            value={value.upiVpa}
            onChange={(e) => onChange({ ...value, upiVpa: e.target.value })}
            disabled={disabled}
            aria-invalid={vpaError ? true : undefined}
            aria-describedby={vpaError ? `${idPrefix}-upi-vpa-error` : undefined}
            className={inputClass}
          />
          {vpaError ? (
            <p id={`${idPrefix}-upi-vpa-error`} className="mt-1 text-xs text-[var(--color-danger-text)]">
              {vpaError}
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor={`${idPrefix}-upi-name`} className="mb-1 block text-xs font-medium">
            Payee name shown in UPI apps
          </label>
          <input
            id={`${idPrefix}-upi-name`}
            maxLength={100}
            placeholder="Defaults to the branch name"
            value={value.upiPayeeName}
            onChange={(e) => onChange({ ...value, upiPayeeName: e.target.value })}
            disabled={disabled}
            className={inputClass}
          />
        </div>
      </div>
    </fieldset>
  );
}

/** Demo mode: the same fields, saved to the demo store (other branch settings are server-only there). */
export function DemoBranchInvoiceProfileForm({ canEdit, editing }: { canEdit: boolean; editing: boolean }) {
  const { state, updateBranchProfile } = useDemoStore();
  const [value, setValue] = useState<BranchInvoiceProfile>(() => invoiceProfileFrom(state.branch));
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const result = updateBranchProfile(value);
    setMessage(
      result.ok
        ? { ok: true, text: "Invoice and UPI details saved." }
        : { ok: false, text: result.error ?? "Could not save." },
    );
  };

  return (
    <form onSubmit={save} className="space-y-3">
      <BranchInvoiceProfileFields value={value} onChange={setValue} disabled={!canEdit || !editing} idPrefix="demo" />
      {message ? (
        <p
          role={message.ok ? "status" : "alert"}
          className={`text-xs ${message.ok ? "text-[var(--color-success-text)]" : "text-[var(--color-danger-text)]"}`}
        >
          {message.text}
        </p>
      ) : null}
      {canEdit && editing ? (
        <Button type="submit" disabled={Boolean(upiVpaError(value.upiVpa))}>
          Save invoice &amp; UPI details
        </Button>
      ) : canEdit ? (
        <p className="text-xs text-[var(--color-text-secondary)]">Turn on Edit mode to change these details.</p>
      ) : (
        <p className="text-xs text-[var(--color-text-secondary)]">You can view these settings but not change them.</p>
      )}
    </form>
  );
}
