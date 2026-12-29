"use client";

import { useCan } from "@/shared/auth/access";
import React from "react";
import { useSession } from "@/shared/auth/session-context";
import { useApiRead } from "@/shared/api/use-api-read";
import { closeCashDesk, createSale, getCashDesk, listSaleItems, openCashDesk, setSalePrice } from "../../api/counter";
import { recordPayment } from "../../api/ledger";
import { CounterView } from "./counter-view";

export function ServerCounterView() {
  const { apiFetch } = useSession();
  const can = useCan();
  // Read apart: selling works while the cash desk or the catalogue cannot be loaded.
  const desk = useApiRead("counter/desk", getCashDesk, "Could not load the cash desk.");
  const catalog = useApiRead("counter/items", listSaleItems, "Could not load the products.");
  return (
    <CounterView
      source={{
        management: can("inventory.manage"),
        desk,
        catalog,
        openDesk: async (floatMinor) => {
          await openCashDesk(apiFetch, floatMinor);
        },
        closeDesk: async (countedMinor, note) => (await closeCashDesk(apiFetch, countedMinor, note)).varianceMinor ?? 0,
        setPrice: (item, salePriceMinor) => setSalePrice(apiFetch, item, salePriceMinor),
        sell: (memberId, lines) => createSale(apiFetch, memberId, lines),
        pay: async (sale, { amountMinor, method, externalReference }) => {
          await recordPayment(apiFetch, {
            memberId: sale.memberId,
            amountMinor,
            currency: sale.invoice.currency,
            method,
            externalReference,
            allocations: [{ invoiceId: sale.invoice.id, amountMinor: Math.min(amountMinor, sale.invoice.totalMinor) }],
          });
        },
      }}
    />
  );
}
