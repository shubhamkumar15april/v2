// Reports and insights API for the reports module. Types come from the generated contract.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type InsightsSummary = components["schemas"]["InsightsSummaryDto"];
export type AttentionList = components["schemas"]["AttentionListDto"];
export type InsightsPeriod = "7d" | "30d" | "90d" | "ytd";

/** A report document: the extras for the report plus `rows` (or `stages` for the lead funnel), at most 2000. */
export type ReportDocument = Record<string, unknown>;

export interface ReportWindow {
  name: string;
  fromDay: string;
  toDay: string;
}

function reportQuery(window: ReportWindow, format: "json" | "csv"): string {
  const qs = new URLSearchParams({ from: window.fromDay, to: window.toDay, format });
  return `/api/v1/reports/${encodeURIComponent(window.name)}?${qs.toString()}`;
}

/** Runs a named report as JSON. */
export async function runReport(apiFetch: ApiFetch, window: ReportWindow): Promise<ReportDocument> {
  const { data } = await apiFetch<ReportDocument>(reportQuery(window, "json"));
  return data;
}

/** The audited CSV download link for a report. */
export function reportCsvUrl(window: ReportWindow): string {
  return reportQuery(window, "csv");
}

/** KPI totals for a period and the attention counters. */
export async function loadInsights(
  apiFetch: ApiFetch,
  period: InsightsPeriod,
): Promise<{ summary: InsightsSummary; attention: AttentionList }> {
  const [summary, attention] = await Promise.all([
    apiFetch<InsightsSummary>(`/api/v1/insights/summary?period=${period}`),
    apiFetch<AttentionList>("/api/v1/insights/attention-list"),
  ]);
  return { summary: summary.data, attention: attention.data };
}
