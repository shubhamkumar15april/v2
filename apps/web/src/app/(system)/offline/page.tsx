"use client";

import React from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";

export default function OfflinePage() {
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Offline" subtitle="Network connectivity is required for Forge operations" />
      <Card>
        <div className="mb-3 flex items-center justify-between">
          <CardTitle>Connection unavailable</CardTitle>
          <StatusBadge tone="warning" label="Offline" />
        </div>
        <p className="text-sm text-[var(--color-text-secondary)]">
          You are offline. This action needs a connection. No member, booking, or financial records are cached on this
          device.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Retry connection</span>
          </button>
          <Link
            href="/overview"
            className="inline-flex min-h-11 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-4 py-2 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
          >
            Go to Today
          </Link>
        </div>
      </Card>
    </div>
  );
}
