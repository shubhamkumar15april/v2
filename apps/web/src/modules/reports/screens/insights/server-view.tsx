"use client";

import React, { useRef, useState } from "react";
import { useApiRead } from "@/shared/api/use-api-read";
import { useCustomization } from "@/shared/customization/preferences";
import { formatDate } from "@/shared/lib/format";
import { ReadSection } from "@/shared/ui/read-section";
import { loadInsights, type InsightsPeriod } from "../../api/reports";
import { InsightsHeader } from "./insights-header";
import { InsightsReport, isInsightsPeriod } from "./insights-report";

export function ServerInsightsView() {
  const { prefs } = useCustomization();
  const insView = prefs.views.insights;
  const [chosen, setChosen] = useState<InsightsPeriod | null>(null);
  const period = chosen ?? (isInsightsPeriod(insView.defaultFilter) ? insView.defaultFilter : "30d");
  const askServer = useRef(false);
  const read = useApiRead(
    `insights:${period}`,
    (apiFetch) => loadInsights(apiFetch, period, askServer.current),
    "Failed to load insights.",
    { keepPrevious: true },
  );
  const refresh = async () => {
    askServer.current = true;
    await read.reload();
    askServer.current = false;
  };

  return (
    <div className="space-y-6">
      <InsightsHeader
        subtitle={
          read.data
            ? `Trends from ${formatDate(read.data.fromDay)} to ${formatDate(read.data.toDay)}`
            : "Money and check-ins over time"
        }
        period={period}
        onPeriod={setChosen}
        onRefresh={() => void refresh()}
        refreshing={read.refreshing}
      />
      <ReadSection read={{ ...read, reload: refresh }} label="analytics" placeholderClassName="min-h-56">
        {(summary) => (
          <InsightsReport
            figures={{ ...summary, openRecordChecks: summary.attention.openReconciliationIncidentsCount }}
            pageSize={insView.pageSize}
            compact={insView.density === "compact"}
          />
        )}
      </ReadSection>
    </div>
  );
}
