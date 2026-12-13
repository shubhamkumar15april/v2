import React from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";

export default function ForbiddenPage() {
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Access denied" backHref="/overview" backLabel="Overview" />
      <Card>
        <div className="mb-3 flex items-center justify-between">
          <CardTitle>403 — Forbidden</CardTitle>
          <StatusBadge tone="danger" label="Restricted" />
        </div>
        <p className="text-sm text-[var(--color-text-secondary)]">
          Your signed-in role does not have permission to view this page or perform this action.
        </p>
        <div className="mt-4 flex gap-3">
          <Link
            href="/overview"
            className="inline-flex min-h-11 items-center rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]"
          >
            Return to Overview
          </Link>
          <Link
            href="/portal"
            className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-border)] px-4 py-2 text-sm font-medium hover:bg-[var(--color-bg-subtle)]"
          >
            Go to Portal
          </Link>
        </div>
      </Card>
    </div>
  );
}
