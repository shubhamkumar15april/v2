"use client";

import { useCan } from "@/shared/auth/access";
import React from "react";
import { closeDesk, openDesk, paySale, readCounter, sell, setPrice } from "@/demo/demo-counter";
import { useDemoStore, type DemoActionResult } from "@/demo/demo-store";
import { CounterRefusal, CounterView } from "./counter-view";

/** The value of a demo step, or its refusal as the error the view shows. */
function settle<T>(result: DemoActionResult<T>): T {
  if (!result.ok) throw new CounterRefusal(result.error ?? "The change was not saved.");
  return result.data as T;
}

const loaded = <T,>(data: T) => ({ data, loading: false, refreshing: false, error: null, reload: async () => {} });

export function DemoCounterView() {
  const { state, apply } = useDemoStore();
  const can = useCan();
  const { items, current, recent } = readCounter(state);
  return (
    <CounterView
      source={{
        management: can("inventory.manage"),
        desk: loaded({ current, recent }),
        catalog: loaded(items),
        openDesk: async (floatMinor) => settle(apply((s) => openDesk(s, floatMinor))),
        closeDesk: async (countedMinor, note) => settle(apply((s) => closeDesk(s, countedMinor, note))),
        setPrice: async (item, salePriceMinor) => settle(apply((s) => setPrice(s, item.id, salePriceMinor))),
        sell: async (memberId, lines) => {
          const invoice = settle(apply((s) => sell(s, memberId, lines)));
          return { memberId, invoice };
        },
        pay: async (sale, input) => settle(apply((s) => paySale(s, sale.invoice.id, input))),
      }}
    />
  );
}
