"use client";

import React, { useEffect, useState } from "react";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { formatDate } from "@/shared/lib/format";
import { loadInsights, type AttentionList, type InsightsPeriod, type InsightsSummary } from "../../api/reports";
import { InsightsHeader } from "./insights-header";
import { InsightsReport, isInsightsPeriod } from "./insights-report";

export function ServerInsightsView() {
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const insView = prefs.views.insights;
  const [chosen, setChosen] = useState<InsightsPeriod | null>(null);
  const period = chosen ?? (isInsightsPeriod(insView.defaultFilter) ? insView.defaultFilter : "30d");
  const [answer, setAnswer] = useState<{ summary: InsightsSummary; attention: AttentionList } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    loadInsights(apiFetch, period)
      .then((loaded) => {
        if (!active) return;
        setAnswer(loaded);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load insights.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, period]);

  const summary = answer?.summary;
  return (
    <div className="space-y-6">
      <InsightsHeader
        subtitle={
          summary
            ? `Trends from ${formatDate(summary.fromDay)} to ${formatDate(summary.toDay)}`
            : "Money and attendance over time"
        }
        period={period}
        onPeriod={setChosen}
      />

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}

      {!answer && !error ? (
        <div role="status" className="grid gap-6 @3xl:grid-cols-2" aria-busy="true" aria-label="Loading analytics">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="h-56 animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)]"
            />
          ))}
        </div>
      ) : null}

      {answer ? (
        <InsightsReport
          figures={{ ...answer.summary, openRecordChecks: answer.attention.openReconciliationIncidentsCount }}
          pageSize={insView.pageSize}
          compact={insView.density === "compact"}
        />
      ) : null}
    </div>
  );
}
