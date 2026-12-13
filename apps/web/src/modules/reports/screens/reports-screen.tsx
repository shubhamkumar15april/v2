"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { isDemoMode } from "@/shared/config/mode";
import { formatMoneyMinor } from "@/shared/lib/format";

function humanizeReportKey(key: string): string {
  const clean = key.replace(/Minor$/, "");
  return clean
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/^./, (c) => c.toUpperCase());
}

const REPORT_OPTIONS = [
  { id: "cash_summary", label: "Payments & Refunds (Cash Summary)" },
  { id: "outstanding_balances", label: "Invoices & Outstanding Balances" },
  { id: "membership_status", label: "Membership Status" },
  { id: "renewals", label: "Renewals Due" },
  { id: "attendance", label: "Attendance" },
  { id: "class_bookings", label: "Class Bookings" },
  { id: "expenses", label: "Expenses" },
  { id: "lead_funnel", label: "Lead Funnel" },
] as const;

export default function ReportsScreen() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const rptView = prefs.views.reports;
  const [reportOverride, setReportOverride] = useState<string | null>(null);
  const reportName =
    reportOverride ??
    (REPORT_OPTIONS.some((o) => o.id === rptView.defaultFilter) ? rptView.defaultFilter : "cash_summary");
  const [fromDay, setFromDay] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return d.toISOString().slice(0, 10);
  });
  const [toDay, setToDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runReport = useCallback(async () => {
    if (demo || !authenticated) return;
    setLoadingReport(true);
    try {
      const qs = new URLSearchParams({ from: fromDay, to: toDay, format: "json" });
      const { data } = await apiFetch<Record<string, unknown>>(`/api/v1/reports/${reportName}?${qs.toString()}`);
      setResult(data);
      setError(null);
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiProblemError ? err.message : "Failed to generate report.");
    } finally {
      setLoadingReport(false);
    }
  }, [apiFetch, authenticated, demo, fromDay, reportName, toDay]);

  const isSnapshotReport =
    reportName === "outstanding_balances" ||
    reportName === "lead_funnel" ||
    reportName === "membership_status" ||
    reportName === "renewals";

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const qs = new URLSearchParams({ from: fromDay, to: toDay, format: "json" });
    void Promise.resolve().then(() => {
      if (active) setLoadingReport(true);
    }).then(() => apiFetch<Record<string, unknown>>(`/api/v1/reports/${reportName}?${qs.toString()}`))
      .then(({ data }) => {
        if (active) {
          setResult(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setResult(null);
          setError(err instanceof ApiProblemError ? err.message : "Failed to generate report.");
        }
      })
      .finally(() => {
        if (active) setLoadingReport(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, fromDay, reportName, toDay]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Reports & Exports" subtitle="Filterable branch-scoped reports with audited CSV exports" />
        <Card>
          <CardTitle>Reports & Exports (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Audited SQL-reconciled reports and CSV exports run in server mode.</p>
        </Card>
      </div>
    );
  }

  const csvUrl = `/api/v1/reports/${reportName}?from=${encodeURIComponent(fromDay)}&to=${encodeURIComponent(toDay)}&format=csv`;
  const rows = Array.isArray(result?.rows)
    ? (result.rows as Record<string, unknown>[])
    : Array.isArray(result?.stages)
      ? (result.stages as Record<string, unknown>[])
      : null;
  const columns = rows && rows.length > 0 ? Object.keys(rows[0]!) : [];
  const reportCurrency = typeof result?.currency === "string" ? result.currency : "INR";
  const summaryEntries = result
    ? Object.entries(result).filter(
        ([k, v]) =>
          k !== "rows" &&
          k !== "stages" &&
          k !== "report" &&
          k !== "currency" &&
          (typeof v === "number" || typeof v === "string"),
      )
    : [];

  const cellPad = rptView.density === "compact" ? "py-1.5" : "py-2";
  const displayedRows = rows ? rows.slice(0, rptView.pageSize) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Exports"
        subtitle="Filterable branch-scoped reports with audited CSV exports"
        actions={
          <ViewCustomizer
            sectionKey="reports"
            title="Reports"
            filterOptions={REPORT_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
            onApplyFilter={setReportOverride}
          />
        }
      />

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}

      <Card>
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <label htmlFor="rpt-name" className="mb-1 block text-xs font-medium">
              Report
            </label>
            <select
              id="rpt-name"
              value={reportName}
              onChange={(e) => setReportOverride(e.target.value)}
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
            >
              {REPORT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rpt-from" className="mb-1 block text-xs font-medium">
              From {isSnapshotReport ? "(snapshot)" : ""}
            </label>
            <input
              id="rpt-from"
              type="date"
              disabled={isSnapshotReport}
              value={fromDay}
              onChange={(e) => setFromDay(e.target.value)}
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>
          <div>
            <label htmlFor="rpt-to" className="mb-1 block text-xs font-medium">
              To {isSnapshotReport ? "(snapshot)" : ""}
            </label>
            <input
              id="rpt-to"
              type="date"
              disabled={isSnapshotReport}
              value={toDay}
              onChange={(e) => setToDay(e.target.value)}
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" loading={loadingReport} onClick={() => void runReport()}>
            Refresh report
          </Button>
          <Button asChild variant="secondary">
            <a href={csvUrl} download>
              Download CSV
            </a>
          </Button>
        </div>
      </Card>

      {!result && !error ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Generating report...</p>
        </Card>
      ) : result ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{REPORT_OPTIONS.find((x) => x.id === reportName)?.label ?? reportName}</CardTitle>
            {rows && rows.length > rptView.pageSize ? (
              <span className="text-xs text-[var(--color-text-secondary)]">
                Showing first {rptView.pageSize} of {rows.length} rows — Download CSV for full export
              </span>
            ) : null}
          </div>
          {summaryEntries.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {summaryEntries.map(([key, val]) => {
                const displayVal =
                  key.endsWith("Minor") && typeof val === "number"
                    ? formatMoneyMinor(val, reportCurrency)
                    : String(val ?? "—");
                return (
                  <div
                    key={key}
                    className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3"
                  >
                    <p className="text-xs font-medium text-[var(--color-text-secondary)]">{humanizeReportKey(key)}</p>
                    <p className="font-display tabular-nums mt-1 text-base font-bold text-[var(--color-text-primary)]">
                      {displayVal}
                    </p>
                  </div>
                );
              })}
            </div>
          ) : null}
          {displayedRows ? (
            displayedRows.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">No rows matched the selected period.</p>
            ) : (
              <div tabIndex={0} role="region" aria-label="Report data table" className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                      {columns.map((c) => (
                        <th key={c} className="py-2 pr-3 font-medium">
                          {humanizeReportKey(c)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {displayedRows.map((row, i) => (
                      <tr key={i} className="border-b border-[var(--color-border)]">
                        {columns.map((c) => {
                          const rawVal = row[c];
                          const rowCurrency = typeof row.currency === "string" ? row.currency : reportCurrency;
                          const formatted =
                            c.endsWith("Minor") && typeof rawVal === "number"
                              ? formatMoneyMinor(rawVal, rowCurrency)
                              : String(rawVal ?? "—");
                          return (
                            <td key={c} className={`tabular-nums ${cellPad} pr-3 text-xs`}>
                              {formatted}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(result)
                .filter(([k]) => k !== "rows" && k !== "currency")
                .map(([key, val]) => {
                  const currency = typeof result.currency === "string" ? result.currency : "INR";
                  const displayVal =
                    key.endsWith("Minor") && typeof val === "number"
                      ? formatMoneyMinor(val, currency)
                      : typeof val === "object" && val !== null
                        ? Object.entries(val as Record<string, unknown>)
                            .map(([sk, sv]) => `${humanizeReportKey(sk)}: ${String(sv ?? "—")}`)
                            .join(" · ")
                        : String(val ?? "—");
                  return (
                    <div
                      key={key}
                      className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-4"
                    >
                      <p className="text-xs font-medium text-[var(--color-text-secondary)]">
                        {humanizeReportKey(key)}
                      </p>
                      <p className="font-display tabular-nums mt-1.5 text-lg font-bold text-[var(--color-text-primary)]">
                        {displayVal}
                      </p>
                    </div>
                  );
                })}
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}
