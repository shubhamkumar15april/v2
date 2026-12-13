"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";

export function PageHeader({
  title,
  subtitle,
  backHref,
  backLabel = "Back",
  onBack,
  actions,
}: {
  title: string;
  subtitle?: string;
  backHref?: string;
  backLabel?: string;
  onBack?: () => void;
  actions?: React.ReactNode;
}) {
  const router = useRouter();

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (backHref) {
      router.push(backHref);
      return;
    }
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    }
  };

  const showBackBar = Boolean(onBack || backHref);

  return (
    <header className="no-print mb-4 flex flex-wrap items-start justify-between gap-3 sm:items-end">
      <div className="min-w-0 flex-1">
        {showBackBar ? (
          <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-secondary)]">
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-medium text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back</span>
            </button>
            {backHref ? (
              <>
                <span aria-hidden="true" className="opacity-50">/</span>
                <Link
                  href={backHref}
                  className="inline-flex min-h-8 items-center font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-accent-text)] hover:underline"
                >
                  {backLabel}
                </Link>
              </>
            ) : null}
          </div>
        ) : null}
        <h1 className="font-display text-xl font-bold tracking-tight text-[var(--color-text-primary)] sm:text-[22px]">
          {title}
        </h1>
        {subtitle ? (
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] sm:text-sm">{subtitle}</p>
        ) : null}
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
