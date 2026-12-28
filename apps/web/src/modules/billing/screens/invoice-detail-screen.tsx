"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { WithQueryId } from "@/shared/routing/query-id";
import { DemoInvoiceDetailView } from "./invoice-detail/demo-view";
import { ServerInvoiceDetailView } from "./invoice-detail/server-view";

export default function InvoiceDetailScreen() {
  return (
    <WithQueryId>
      {(id) => (isDemoMode() ? <DemoInvoiceDetailView id={id} /> : <ServerInvoiceDetailView id={id} />)}
    </WithQueryId>
  );
}
