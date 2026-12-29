"use client";

import { useCan } from "@/shared/auth/access";
import React, { useState } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Notice } from "@/shared/ui";
import { StatusBadge } from "@/shared/ui/status-badge";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { useApiPages } from "@/shared/api/use-api-read";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { Toast } from "@/shared/ui/toast";
import { SkeletonCards } from "@/shared/ui/skeleton";
import { listPaymentEvents, saveProvider, type ProviderConnector, type ProviderInput } from "../api/providers";
import { PaymentProviderCard } from "./payment-provider-card";

/** The Razorpay account behind Pay now, with the newest payment messages it sent. */
export function PayNowConnection() {
  const demo = isDemoMode();
  const { branchId, apiFetch, refreshBranches } = useSession();
  const can = useCan();
  // The first page of payment messages comes with the connector; a save answers with the new one.
  const read = useApiPages(
    "integrations/pay-now",
    (api, cursor) => listPaymentEvents(api, { limit: 10, cursor }),
    "Failed to load the payment connection.",
  );
  const [saved, setSaved] = useState<ProviderConnector | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (demo) {
    return (
      <Card className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Online payments (Razorpay)</CardTitle>
          <StatusBadge tone="neutral" label="Server Mode only" />
        </div>
        <p className="text-xs text-[var(--color-text-secondary)]">
          The demo pretends Razorpay is connected, so you can try Pay now. The real account is connected in the live
          app.
        </p>
      </Card>
    );
  }

  const save = async (input: ProviderInput): Promise<boolean> => {
    setError(null);
    setFeedback(null);
    setBusy(true);
    try {
      const item = await saveProvider(apiFetch, "payment", input);
      setSaved(item);
      setFeedback(item.enabled ? "Saved. Razorpay is connected." : "Saved. Razorpay is switched off.");
      // Payment screens read from the branch list whether Pay now works.
      await refreshBranches();
      return true;
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Razorpay was not saved.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>
      {/* After a failed read the saved keys are unknown, so there is nothing safe to edit. */}
      <ReadSection
        read={read}
        label="the payment connection"
        placeholder={<SkeletonCards label="the payment connection" cards={1} lines={9} className="" />}
      >
        {({ connector, items }) => (
          <PaymentProviderCard
            connector={saved ?? connector}
            events={items}
            moreEvents={<LoadMore read={read} label="Load older payment messages" />}
            canConfigure={can("providers.configure")}
            branchId={branchId}
            busy={busy}
            onSave={save}
          />
        )}
      </ReadSection>
    </div>
  );
}
