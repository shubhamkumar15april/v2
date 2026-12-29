"use client";

import { useCan } from "@/shared/auth/access";
import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { isDemoMode } from "@/shared/config/mode";
import { PageSkeleton } from "@/shared/ui/skeleton";
import { MediaLibraryPanel, VideoLibrary } from "@/modules/media";
import { ClassesFrame } from "./classes/classes-frame";
import { DemoClassesView } from "./classes/demo-view";
import { ServerClassesView } from "./classes/server-view";

function ClassesContent() {
  const tab = useSearchParams().get("tab");
  const can = useCan();
  if (tab === "on-demand") {
    return (
      <ClassesFrame tab="on-demand">
        <VideoLibrary
          kind="class"
          title="Class library"
          emptyText="No on-demand classes yet."
          settings={<MediaLibraryPanel />}
        />
      </ClassesFrame>
    );
  }
  // How full a class is is the gym's business: a member who follows such a link gets the schedule.
  const staff = can("members.read");
  const desk = can("classes.manage");
  const view = tab === "bookings" && staff ? "bookings" : tab === "assignments" && desk ? "assignments" : "schedule";
  return isDemoMode() ? <DemoClassesView view={view} /> : <ServerClassesView view={view} />;
}

export default function ClassesScreen() {
  return (
    <Suspense fallback={<PageSkeleton label="classes" />}>
      <ClassesContent />
    </Suspense>
  );
}
