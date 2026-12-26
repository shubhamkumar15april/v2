"use client";

// The member's own invoices, with Pay now on each one that still has something due.
import { useState } from "react";
import { OnlinePaymentPanel } from "@/modules/billing";
import { formatMoneyMinor } from "@/shared/lib/format";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";

export interface MyInvoice {
  id: string;
  number: string;
  status: string;
  totalMinor: number;
  outstandingMinor: number;
  currency: string;
}

export function MyInvoices({ invoices, onPaid }: { invoices: MyInvoice[]; onPaid: (message: string) => void }) {
  const { onlinePayments } = useBranchProfile();
  const [paying, setPaying] = useState<string | null>(null);
  return (
    <Card>
      <CardTitle className="mb-2">Invoices</CardTitle>
      {invoices.length === 0 ? (
        <p className="text-sm text-[var(--color-text-secondary)]">No invoices on file.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {invoices.map((inv) => (
            <li key={inv.id} className="border-b border-[var(--color-border)] pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs">{inv.number}</span>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="tabular-nums shrink-0">
                    {formatMoneyMinor(inv.totalMinor, inv.currency)} (Due:{" "}
                    {formatMoneyMinor(inv.outstandingMinor, inv.currency)})
                  </span>
                  {onlinePayments && inv.outstandingMinor > 0 && paying !== inv.id ? (
                    <Button
                      type="button"
                      size="sm"
                      aria-label={`Pay now, invoice ${inv.number}`}
                      onClick={() => setPaying(inv.id)}
                    >
                      Pay now
                    </Button>
                  ) : null}
                </span>
              </div>
              {paying === inv.id ? (
                <div className="mt-3 rounded-xl border border-[var(--color-border)] p-4">
                  <OnlinePaymentPanel
                    forMember
                    invoiceId={inv.id}
                    amountMinor={inv.outstandingMinor}
                    currency={inv.currency}
                    onPaid={(paid) => {
                      setPaying(null);
                      onPaid(
                        `${formatMoneyMinor(paid.amountMinor, paid.currency)} received for invoice ${inv.number}.`,
                      );
                    }}
                    onStopped={() => setPaying(null)}
                    onClose={() => setPaying(null)}
                  />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
