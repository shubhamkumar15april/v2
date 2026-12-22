"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";

/**
 * Detail pages take their record id from `?id=` (`/members/view?id=mem_…`) instead of a dynamic path segment,
 * so the same build works as a static export (no per-id HTML) and with SSR (ADR 0005).
 */
export function WithQueryId({
  children,
  fallback = null,
}: {
  children: (id: string) => React.ReactNode;
  fallback?: React.ReactNode;
}) {
  return (
    <Suspense fallback={fallback}>
      <QueryIdReader render={children} />
    </Suspense>
  );
}

function QueryIdReader({ render }: { render: (id: string) => React.ReactNode }) {
  const id = useSearchParams().get("id") ?? "";
  return <>{render(id)}</>;
}
