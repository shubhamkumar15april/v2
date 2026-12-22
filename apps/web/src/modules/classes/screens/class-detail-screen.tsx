"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { WithQueryId } from "@/shared/routing/query-id";
import { ServerClassDetailView } from "./class-detail/server-view";
import { DemoClassDetailView } from "./class-detail/demo-view";

export default function ClassDetailScreen() {
  return (
    <WithQueryId>
      {(id) => (isDemoMode() ? <DemoClassDetailView id={id} /> : <ServerClassDetailView id={id} />)}
    </WithQueryId>
  );
}
