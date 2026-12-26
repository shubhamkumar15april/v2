"use client";

import React, { useCallback, useEffect, useState } from "react";
import { printDocument } from "@/shared/lib/print-document";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { isDemoMode } from "@/shared/config/mode";
import { formatDate, formatDateTime, formatMoneyMinor, formatStatus } from "@/shared/lib/format";
import { useBranchProfile } from "@/shared/lib/use-branch-profile";
import { useBranchToday } from "@/shared/lib/use-branch-time-zone";
import { reportCsvUrl, reportExcelUrl, runReport as fetchReport } from "../api/reports";
import { periodWindow, REPORT_PERIODS, type ReportPeriod } from "../lib/report-periods";

function humanizeReportKey(key: string): string {
  const clean = key.replace(/Minor$/, "");
  if (clean === "upi") return "UPI";
  return clean
    .replace(/([a-z])([A-Z])/g, (_, end: string, start: string) => `${end} ${start.toLowerCase()}`)
    .replaceAll("_", " ")
    .replace(/^./, (c) => c.toUpperCase());
}

/** The two reports an accountant needs; both downloads are in full units (rupees) and open in Excel. */
const ACCOUNT_REPORTS = [
  {
    id: "monthly_accounts",
    label: "Accounts by month",
    hint: "Money received by payment method, refunds, expenses and what is left, one line per month.",
  },
  {
    id: "day_book",
    label: "Day book (all money in and out)",
    hint: "Every payment, refund and expense with its date, invoice, reference and member code.",
  },
] as const;

const OTHER_REPORTS = [
  { id: "cash_summary", label: "Payments & Refunds (Cash Summary)" },
  { id: "outstanding_balances", label: "Invoices & Outstanding Balances" },
  { id: "membership_status", label: "Membership Status" },
  { id: "renewals", label: "Renewals Due" },
  { id: "attendance", label: "Attendance" },
  { id: "class_bookings", label: "Class Bookings" },
  { id: "expenses", label: "Expenses" },
  { id: "lead_funnel", label: "Lead Funnel" },
] as const;

const REPORT_OPTIONS: { id: string; label: string; hint?: string }[] = [...ACCOUNT_REPORTS, ...OTHER_REPORTS];

/** Shown as one line above the figures, not as figures. */
const CONTEXT_FIELDS = new Set(["rows", "stages", "report", "currency", "timeZone", "from", "to", "rolledUpAt"]);

/** "2026-12" → "Dec 2026". */
function formatMonth(month: string): string {
  return formatDate(`${month}-01`).replace(/^\d+ /, "");
}

/** Columns that hold a status code ("partially_paid"), shown as words. */
const CODE_COLUMNS = new Set(["status", "stage", "method", "source", "kind", "type", "entryType"]);

function formatCell(column: string, value: unknown, currency: string, timeZone?: string): string {
  if (column.endsWith("Minor") && typeof value === "number") return formatMoneyMinor(value, currency);
  if (column === "month" && typeof value === "string") return formatMonth(value);
  if (typeof value === "string") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value);
    if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDateTime(value, timeZone);
    if (CODE_COLUMNS.has(column)) return formatStatus(value);
  }
  return String(value ?? "—");
}

/**
 * Column order for the table. The BFF builds rows in PostgreSQL jsonb, which does not keep the order of the fields, so
 * the account reports name theirs.
 */
const COLUMN_ORDER: Record<string, string[]> = {
  monthly_accounts: [
    "month",
    "cashMinor",
    "upiMinor",
    "cardMinor",
    "bankTransferMinor",
    "onlineMinor",
    "otherMinor",
    "receivedMinor",
    "refundsMinor",
    "expensesMinor",
    "balanceMinor",
  ],
  day_book: ["date", "type", "detail", "party", "invoice", "reference", "note", "moneyInMinor", "moneyOutMinor"],
};

/** The totals above the table, in the order they are read; the answer's own order is not kept (see COLUMN_ORDER). */
const TOTAL_ORDER = ["totalReceivedMinor", "totalRefundsMinor", "totalExpensesMinor", "totalBalanceMinor"];

function orderedColumns(reportName: string, rows: Record<string, unknown>[] | null): string[] {
  const first = rows?.[0];
  if (!first) return [];
  // While another report loads, the rows on screen are still the previous one's.
  const order = COLUMN_ORDER[reportName]?.filter((c) => c in first);
  return order?.length ? order : Object.keys(first);
}

/** The most rows a report answers with on screen; the CSV has no limit. */
const MOST_ROWS = 2000;

export default function ReportsScreen() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const rptView = prefs.views.reports;
  const [reportOverride, setReportOverride] = useState<string | null>(null);
  const reportName =
    reportOverride ??
    (REPORT_OPTIONS.some((o) => o.id === rptView.defaultFilter) ? rptView.defaultFilter : "cash_summary");
  const branchToday = useBranchToday();
  const branch = useBranchProfile();
  // Accounts are kept per financial year, so that is where the monthly accounts start; other reports show 30 days.
  const [chosenPeriod, setChosenPeriod] = useState<ReportPeriod | null>(null);
  const [customWindow, setCustomWindow] = useState<{ fromDay: string; toDay: string } | null>(null);
  const period = chosenPeriod ?? (reportName === "monthly_accounts" ? "this_year" : "last_30_days");
  const { fromDay, toDay } = customWindow ?? periodWindow(period, branchToday, branch.financialYearStartMonth);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runReport = useCallback(async () => {
    if (demo || !authenticated) return;
    setLoadingReport(true);
    try {
      const data = await fetchReport(apiFetch, { name: reportName, fromDay, toDay });
      setResult(data);
      setError(null);
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiProblemError ? err.message : "Failed to generate report.");
    } finally {
      setLoadingReport(false);
    }
  }, [apiFetch, authenticated, demo, fromDay, reportName, toDay]);

  // The lead funnel uses the From–To window (F-16), so it is not a snapshot.
  const isSnapshotReport =
    reportName === "outstanding_balances" || reportName === "membership_status" || reportName === "renewals";

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void Promise.resolve()
      .then(() => {
        if (active) setLoadingReport(true);
      })
      .then(() => fetchReport(apiFetch, { name: reportName, fromDay, toDay }))
      .then((data) => {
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

  const selected = REPORT_OPTIONS.find((x) => x.id === reportName);
  const printName = `${selected?.label ?? reportName} ${fromDay} to ${toDay}`;
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    printDocument(printName);
    return () => window.removeEventListener("afterprint", done);
  }, [printName, printing]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Reports & exports" subtitle="Filter this branch's reports and export them as CSV" />
        <Card>
          <CardTitle>Reports & exports (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Audited SQL-reconciled reports and CSV exports run in server mode.
          </p>
        </Card>
      </div>
    );
  }

  const csvUrl = reportCsvUrl({ name: reportName, fromDay, toDay });
  // The rows on screen can still be another report's or period's while the next one loads.
  const excelReady =
    result?.excelAvailable === true && result.report === reportName && result.from === fromDay && result.to === toDay;
  const printReady = result?.report === reportName && !loadingReport;
  const rows = Array.isArray(result?.rows)
    ? (result.rows as Record<string, unknown>[])
    : Array.isArray(result?.stages)
      ? (result.stages as Record<string, unknown>[])
      : null;
  // The Forge id is for tracing an entry back from the download; on screen it only takes room.
  const columns = orderedColumns(reportName, rows);
  const reportCurrency = typeof result?.currency === "string" ? result.currency : "INR";
  const summaryEntries = result
    ? Object.entries(result)
        .filter(([k, v]) => !CONTEXT_FIELDS.has(k) && (typeof v === "number" || typeof v === "string"))
        .sort(([a], [b]) => TOTAL_ORDER.indexOf(a) - TOTAL_ORDER.indexOf(b))
    : [];

  const cellPad = rptView.density === "compact" ? "py-1.5" : "";
  // The screen shows the first rows; the printed report has every row the report returned.
  const displayedRows = rows ? (printing ? rows : rows.slice(0, rptView.pageSize)) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & exports"
        subtitle="Filter this branch's reports and export them as CSV"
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
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}

      <Card className="no-print">
        <div className="grid gap-3 @xl:grid-cols-2 @3xl:grid-cols-5">
          <div className="@xl:col-span-2">
            <label htmlFor="rpt-name" className="mb-1 block text-xs font-medium">
              Report
            </label>
            <select
              id="rpt-name"
              value={reportName}
              onChange={(e) => setReportOverride(e.target.value)}
              className="field w-full"
            >
              <optgroup label="For your accountant">
                {ACCOUNT_REPORTS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Day to day">
                {OTHER_REPORTS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <div>
            <label htmlFor="rpt-period" className="mb-1 block text-xs font-medium">
              Period
            </label>
            <select
              id="rpt-period"
              disabled={isSnapshotReport}
              value={customWindow ? "custom" : period}
              onChange={(e) => {
                if (e.target.value === "custom") {
                  setCustomWindow({ fromDay, toDay });
                  return;
                }
                setCustomWindow(null);
                setChosenPeriod(e.target.value as ReportPeriod);
              }}
              className="field w-full disabled:cursor-not-allowed disabled:opacity-60"
            >
              {REPORT_PERIODS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
              <option value="custom">Own dates</option>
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
              onChange={(e) => {
                if (e.target.value) setCustomWindow({ fromDay: e.target.value, toDay });
              }}
              className="field w-full disabled:cursor-not-allowed disabled:opacity-60"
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
              onChange={(e) => {
                if (e.target.value) setCustomWindow({ fromDay, toDay: e.target.value });
              }}
              className="field w-full disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>
        </div>
        {selected?.hint ? (
          <p className="mt-3 text-xs text-[var(--color-text-secondary)]">
            {selected.hint} The download is in full amounts and opens in Excel.
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" loading={loadingReport} onClick={() => void runReport()}>
            Refresh report
          </Button>
          <Button asChild variant="secondary">
            <a href={csvUrl} download>
              Download CSV
            </a>
          </Button>
          {excelReady ? (
            <Button asChild variant="secondary">
              <a href={reportExcelUrl({ name: reportName, fromDay, toDay })} download>
                Download Excel
              </a>
            </Button>
          ) : null}
          <Button type="button" variant="secondary" disabled={!printReady} onClick={() => setPrinting(true)}>
            Print or save PDF
          </Button>
        </div>
      </Card>

      {!result && !error ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Generating report...</p>
        </Card>
      ) : result ? (
        <Card className="print-document space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="hidden text-sm font-semibold print:block">{branch.name}</p>
              <CardTitle>{selected?.label ?? reportName}</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                {typeof result.from === "string" && typeof result.to === "string"
                  ? `${formatDate(result.from)} to ${formatDate(result.to)}`
                  : null}
                {typeof result.rolledUpAt === "string"
                  ? ` · Figures as of ${formatDateTime(result.rolledUpAt, branch.timeZone)}`
                  : null}
              </p>
            </div>
            {rows && rows.length > rptView.pageSize ? (
              <span className="no-print text-xs text-[var(--color-text-secondary)]">
                Showing first {rptView.pageSize} of {rows.length} rows — Download CSV for full export
              </span>
            ) : null}
          </div>
          {rows && rows.length >= MOST_ROWS ? (
            <p className="hidden text-xs print:block">First {MOST_ROWS} rows. The CSV download has every row.</p>
          ) : null}
          {summaryEntries.length > 0 ? (
            <div className="grid gap-3 @xl:grid-cols-2 @3xl:grid-cols-4">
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
                <table className="data-table">
                  <thead>
                    <tr>
                      {columns.map((c) => (
                        <th key={c}>{humanizeReportKey(c)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {displayedRows.map((row, i) => (
                      <tr key={i}>
                        {columns.map((c) => {
                          const rawVal = row[c];
                          const rowCurrency = typeof row.currency === "string" ? row.currency : reportCurrency;
                          return (
                            <td key={c} className={`tabular-nums ${cellPad}`}>
                              {formatCell(
                                c,
                                rawVal,
                                rowCurrency,
                                typeof result.timeZone === "string" ? result.timeZone : undefined,
                              )}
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
            <div className="grid gap-3 @xl:grid-cols-2 @3xl:grid-cols-3">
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
                      <p className="text-xs font-medium text-[var(--color-text-secondary)]">{humanizeReportKey(key)}</p>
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
