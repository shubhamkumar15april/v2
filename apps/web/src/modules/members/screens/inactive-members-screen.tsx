"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { inactiveHref } from "../lib/status-filter";

const LOADING = <p className="text-sm text-[var(--color-text-secondary)]">Opening inactive members...</p>;

/** Keeps the group an old link named (`?tab=none`). */
function InactiveMembersRedirect() {
  const router = useRouter();
  const group = useSearchParams().get("tab");
  useEffect(() => {
    router.replace(inactiveHref(group));
  }, [group, router]);
  return LOADING;
}

/** /members/inactive: now a status in the Members directory's filter. */
export default function InactiveMembersScreen() {
  return (
    <Suspense fallback={LOADING}>
      <InactiveMembersRedirect />
    </Suspense>
  );
}
