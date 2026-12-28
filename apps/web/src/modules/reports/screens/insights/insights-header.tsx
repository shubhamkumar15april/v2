import React from "react";
import Link from "next/link";
import { Download, RefreshCw } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { Button } from "@/shared/ui/button";
import type { InsightsPeriod } from "../../api/reports";
import { INSIGHTS_PERIODS, isInsightsPeriod } from "./insights-report";

export function InsightsHeader({
  subtitle,
  period,
  onPeriod,
  onRefresh,
  refreshing = false,
}: {
  subtitle: string;
  period: InsightsPeriod;
  onPeriod: (period: InsightsPeriod) => void;
  /** Reads the figures again. Left out where they are always current (Demo Mode). */
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const choose = (value: string) => {
    if (isInsightsPeriod(value)) onPeriod(value);
  };
  return (
    <PageHeader
      title="Analytics"
      subtitle={subtitle}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Period" value={period} onChange={(e) => choose(e.target.value)} className="field w-auto">
            {INSIGHTS_PERIODS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {onRefresh ? (
            <Button type="button" variant="secondary" loading={refreshing} onClick={onRefresh}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          ) : null}
          <ViewCustomizer
            sectionKey="insights"
            title="Analytics"
            filterOptions={[...INSIGHTS_PERIODS]}
            onApplyFilter={choose}
          />
          <Button asChild variant="secondary">
            <Link href="/reports">
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Reports & exports</span>
            </Link>
          </Button>
        </div>
      }
    />
  );
}
