"use client";

import React from "react";
import { isDemoMode } from "@/shared/config/mode";
import { VideoLibrary } from "@/modules/media";
import { ServerClassesView } from "./classes/server-view";
import { DemoClassesView } from "./classes/demo-view";

export default function ClassesScreen() {
  return (
    <div className="space-y-6">
      {isDemoMode() ? <DemoClassesView /> : <ServerClassesView />}
      <VideoLibrary kind="class" title="On-demand classes" emptyText="No on-demand classes yet." />
    </div>
  );
}
