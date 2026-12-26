"use client";

// What a branch still needs before it can take a kind of payment, filled in where the desk meets it: connecting
// Razorpay for Pay now, and the UPI ID for the branch's own QR. These sit inside payment forms, so they are not
// forms themselves, and Enter saves them rather than the payment around them.
import React, { useState } from "react";
import { CreditCard } from "lucide-react";
import { RazorpayConnectForm } from "@/modules/integrations";
import { saveBranchUpi } from "@/modules/organization";
import { useDemoStore } from "@/demo/demo-store";
import { Button } from "@/shared/ui/button";
import { OwnerStepUpFields, ownerStepUp } from "@/shared/ui/owner-step-up-fields";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { isUpiVpa } from "@/shared/lib/upi-vpa";

const box = "no-print rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4 text-sm";

function useIsOwner(): boolean {
  const { user } = useSession();
  const { state } = useDemoStore();
  return isDemoMode() ? state.activeRole === "owner" : user?.role === "owner";
}

/** Shown for "Pay online" until the branch is connected. */
export function OnlinePaymentSetup({ idPrefix }: { idPrefix: string }) {
  const isOwner = useIsOwner();
  const { refreshBranches } = useSession();
  const { details, reloadDetails } = useBranchProfile();
  // Not knowing whether Razorpay is connected is not the same as it being off: never ask to connect it again.
  if (details === "loading") {
    return (
      <p role="status" className={box} data-testid="online-payment-loading">
        Checking whether Pay now is connected…
      </p>
    );
  }
  if (details === "error") {
    return (
      <div role="alert" className={`${box} space-y-2`} data-testid="online-payment-error">
        <p className="font-semibold text-[var(--color-danger-text)]">Could not check whether Pay now is connected.</p>
        <p className="text-[var(--color-text-secondary)]">You can still record a payment made another way.</p>
        <Button type="button" variant="secondary" size="sm" onClick={() => void reloadDetails()}>
          Try again<span className="sr-only">: Pay now</span>
        </Button>
      </div>
    );
  }
  return (
    <div className={`${box} space-y-3`} data-testid="online-payment-setup">
      <div>
        <p className="flex items-center gap-2 font-semibold text-[var(--color-text-primary)]">
          <CreditCard className="h-4 w-4" aria-hidden="true" />
          Connect Razorpay to use Pay now
        </p>
        <p className="mt-1 text-[var(--color-text-secondary)]">
          {isOwner
            ? "One time only. Members then pay by UPI, card, net banking or wallet, and the payment is recorded by itself."
            : "Ask an owner to connect Razorpay. Until then, choose another payment method."}
        </p>
      </div>
      {isOwner ? <RazorpayConnectForm idPrefix={idPrefix} onConnected={refreshBranches} /> : null}
    </div>
  );
}

/** Shown in place of the branch's UPI QR until it has a UPI ID. */
export function BranchUpiSetup() {
  const isOwner = useIsOwner();
  const demo = isDemoMode();
  const { apiFetch, refreshBranches } = useSession();
  const { updateBranchProfile } = useDemoStore();
  const profile = useBranchProfile();
  const [vpa, setVpa] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = React.useId();

  const save = async () => {
    if (!isUpiVpa(vpa)) {
      setError("Enter a UPI ID such as yourgym@okaxis.");
      return;
    }
    setError(null);
    if (demo) {
      const saved = updateBranchProfile({
        address: profile.address ?? "",
        upiVpa: vpa,
        upiPayeeName: profile.upiPayeeName ?? "",
      });
      if (!saved.ok) setError(saved.error ?? "The UPI ID was not saved.");
      return;
    }
    if (!password) {
      setError("Enter your current password to set the UPI ID.");
      return;
    }
    setBusy(true);
    try {
      await saveBranchUpi(apiFetch, vpa.trim(), ownerStepUp(password, code));
      await refreshBranches();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "The UPI ID was not saved.");
    } finally {
      setPassword("");
      setCode("");
      setBusy(false);
    }
  };

  const saveOnEnter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    void save();
  };

  return (
    <div className={`${box} space-y-2`} data-testid="upi-qr-setup" onKeyDown={saveOnEnter}>
      <p className="font-semibold text-[var(--color-text-primary)]">Show a UPI QR here</p>
      {isOwner ? (
        <>
          <label htmlFor={inputId} className="block text-[var(--color-text-secondary)]">
            Type the gym&apos;s UPI ID once. The QR then asks for the exact amount due.
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              id={inputId}
              value={vpa}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              placeholder="yourgym@okaxis"
              onChange={(e) => setVpa(e.target.value)}
              className="field min-w-0 flex-1"
            />
            <Button type="button" variant="secondary" loading={busy} onClick={() => void save()}>
              Save UPI ID
            </Button>
          </div>
          {!demo && vpa.trim() ? (
            <>
              <p className="text-xs text-[var(--color-text-secondary)]">
                This decides who receives UPI payments at this branch. Confirm with your own password.
              </p>
              <OwnerStepUpFields
                idPrefix={`${inputId}-payee`}
                passwordLabel="Your current password"
                password={password}
                totp={code}
                onPasswordChange={setPassword}
                onTotpChange={setCode}
                disabled={busy}
              />
            </>
          ) : null}
          {error ? (
            <p role="alert" className="text-[var(--color-danger-text)]">
              {error}
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-[var(--color-text-secondary)]">
          Ask an owner to add the gym&apos;s UPI ID. You can still record a UPI payment.
        </p>
      )}
    </div>
  );
}
