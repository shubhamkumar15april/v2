"use client";

import React, { use } from "react";
import { isDemoMode } from "@/shared/config/mode";
import { ServerInvoiceDetailView } from "./invoice-detail/server-view";
import { DemoInvoiceDetailView } from "./invoice-detail/demo-view";

export default function InvoiceDetailScreen({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoInvoiceDetailView id={id} /> : <ServerInvoiceDetailView id={id} />;
}
