"use client";

import React from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

export function NotFoundContent() {
  const demo = isDemoMode();
  const { user, authenticated } = useSession();
  const isPortalOnly = !demo && (user?.role === "trainer" || user?.role === "member");
  const primaryHref = demo ? "/overview" : !authenticated ? "/login" : isPortalOnly ? "/portal" : "/overview";
  const primaryLabel = demo ? "Overview" : !authenticated ? "Sign in" : isPortalOnly ? "Portal" : "Overview";

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Page not found" backHref={primaryHref} backLabel={primaryLabel} />
      <Card>
        <div className="mb-3 flex items-center justify-between">
          <CardTitle>404 — Not found</CardTitle>
          <StatusBadge tone="neutral" label="Unavailable" />
        </div>
        <p className="text-sm text-[var(--color-text-secondary)]">
          The requested page or record does not exist or is outside your active branch scope.
        </p>
        <div className="mt-4 flex gap-3">
          {demo ? (
            <>
              <Link
                href="/overview"
                className="inline-flex min-h-11 items-center rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]"
              >
                Overview
              </Link>
              <Link
                href="/portal"
                className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-border)] px-4 py-2 text-sm font-medium hover:bg-[var(--color-bg-subtle)]"
              >
                Portal
              </Link>
            </>
          ) : (
            <Link
              href={primaryHref}
              className="inline-flex min-h-11 items-center rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]"
            >
              {primaryLabel}
            </Link>
          )}
        </div>
      </Card>
    </div>
  );
}
