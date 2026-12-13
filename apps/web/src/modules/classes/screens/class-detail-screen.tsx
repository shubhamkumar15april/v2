"use client";

import React, { use } from "react";
import { isDemoMode } from "@/shared/config/mode";
import { ServerClassDetailView } from "./class-detail/server-view";
import { DemoClassDetailView } from "./class-detail/demo-view";

export default function ClassDetailScreen({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoClassDetailView id={id} /> : <ServerClassDetailView id={id} />;
}
