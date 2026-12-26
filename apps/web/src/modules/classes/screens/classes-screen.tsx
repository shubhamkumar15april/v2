"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ROLE_GROUPS } from "@/shared/auth/route-access";
import { isDemoMode } from "@/shared/config/mode";
import { useNavAudience } from "@/shared/navigation";
import { MediaLibraryPanel, VideoLibrary } from "@/modules/media";
import { ClassesFrame } from "./classes/classes-frame";
import { ServerClassesView } from "./classes/server-view";
import { DemoClassesView } from "./classes/demo-view";

function ClassesContent() {
  const tab = useSearchParams().get("tab");
  const { role } = useNavAudience();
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
  const staff = (ROLE_GROUPS.staff as readonly string[]).includes(role ?? "");
  const desk = (ROLE_GROUPS.desk as readonly string[]).includes(role ?? "");
  const view = tab === "bookings" && staff ? "bookings" : tab === "assignments" && desk ? "assignments" : "schedule";
  return isDemoMode() ? <DemoClassesView view={view} /> : <ServerClassesView view={view} />;
}

export default function ClassesScreen() {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading classes...</p>}>
      <ClassesContent />
    </Suspense>
  );
}
