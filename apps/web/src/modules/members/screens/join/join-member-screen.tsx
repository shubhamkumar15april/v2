"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { JoinLoading, JoinSuspense } from "./join-flow";

/** Old join-flow addresses (/enroll, /enroll/plan) open Enroll and pay, keeping the member and lead they named. */
function JoinRedirect() {
  const router = useRouter();
  const search = useSearchParams();
  useEffect(() => {
    const next = new URLSearchParams();
    for (const key of ["memberId", "leadId"]) {
      const value = search.get(key);
      if (value) next.set(key, value);
    }
    const query = next.toString();
    router.replace(query ? `/members/new?${query}` : "/members/new");
  }, [router, search]);
  return <JoinLoading label="Opening Enroll and pay..." />;
}

/** /enroll and /enroll/plan: moved into Enroll and pay (/members/new). */
export default function JoinRedirectScreen() {
  return (
    <JoinSuspense>
      <JoinRedirect />
    </JoinSuspense>
  );
}
