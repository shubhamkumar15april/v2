"use client";

import { useCan } from "@/shared/auth/access";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Download, FileUp } from "lucide-react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { EmptyState } from "@/shared/ui/empty-state";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { downloadCsv, parseCsv } from "@/shared/lib/csv";
import { cn } from "@/shared/lib/utils";
import { MEMBERS_MENU, SecondaryLayout } from "@/shared/navigation";
import { applyMemberImport, previewMemberImport, type ImportApplied, type ImportPreview } from "../api/imports";
import { ColumnMatching } from "../components/column-matching";
import {
  decodeCsvFile,
  isTemplate,
  matchColumns,
  MEMBER_FIELDS,
  memberCsv,
  type ColumnMap,
  type MemberField,
} from "../lib/member-columns";
import { TableRegion } from "@/shared/ui/table-region";

const MAX_BYTES = 5 * 1024 * 1024;

const downloadTemplate = () => downloadCsv("forge-members-template.csv", [MEMBER_FIELDS.map((field) => field.id)]);

export default function MemberImportScreen() {
  const demo = isDemoMode();
  const { online, branchId, getCsrfToken, apiFetch } = useSession();
  const can = useCan();
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [changes, setChanges] = useState<Partial<ColumnMap>>({});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [applied, setApplied] = useState<ImportApplied | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const file = useMemo(() => {
    const parsed = parseCsv(csvText);
    const headers = parsed?.rows[0];
    if (!parsed || !headers || parsed.rows.length < 2) return null;
    return { headers, rows: parsed.rows.slice(1), delimiter: parsed.delimiter, matched: matchColumns(headers) };
  }, [csvText]);
  const columns = file ? { ...file.matched, ...changes } : null;

  /** Another file, text or column makes the earlier check out of date. */
  const startOver = () => {
    setPreview(null);
    setApplied(null);
    setError(null);
  };

  const readFile = async (chosen: File | undefined) => {
    if (!chosen) return;
    startOver();
    if (chosen.size > MAX_BYTES) {
      setError("CSV file exceeds the 5 MiB limit.");
      return;
    }
    const read = decodeCsvFile(await chosen.arrayBuffer());
    if ("problem" in read) {
      setError(read.problem);
      return;
    }
    setChanges({});
    setCsvText(read.text);
    setFileName(chosen.name);
  };

  const chooseColumn = (field: MemberField, column: number | null) => {
    startOver();
    setChanges((current) => ({ ...current, [field]: column }));
  };

  const downloadRowsToFix = () => {
    if (!file || !preview) return;
    // Row 1 is the header, so row n of the check is the file's row n - 2.
    downloadCsv("forge-members-to-fix.csv", [
      [...file.headers, "What to fix"],
      ...preview.errors.map((problem) => [
        ...file.headers.map((_, index) => file.rows[problem.rowNumber - 2]?.[index] ?? ""),
        problem.reason,
      ]),
    ]);
  };

  const handlePreview = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setApplied(null);
    if (!csvText.trim()) {
      setError("Upload or paste CSV content first.");
      return;
    }

    setSubmitting(true);
    try {
      // A file with the import's own columns goes as it is, so the same file is recognised the next time.
      const asIs = !file || !columns || (isTemplate(file.headers, file.delimiter) && Object.keys(changes).length === 0);
      const csv = asIs ? csvText : memberCsv(file.rows, columns);
      const data = await previewMemberImport(csv, { csrfToken: getCsrfToken(), branchId });
      setPreview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to preview CSV import.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleApply = async () => {
    if (!preview) return;
    setError(null);
    setSubmitting(true);
    try {
      const data = await applyMemberImport(apiFetch, preview);
      setApplied(data);
      setApplyOpen(false);
    } catch (err) {
      setApplyOpen(false);
      setError(err instanceof ApiProblemError ? err.message : "Failed to apply CSV import.");
    } finally {
      setSubmitting(false);
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Import members"
          subtitle="Bring members in from a spreadsheet. Nothing is added until an owner confirms."
          backHref="/members"
        />
        <SecondaryLayout menu={MEMBERS_MENU} basePath="/members">
          <EmptyState
            icon={FileUp}
            title="Not available in the demo"
            description="Members are imported from a file on the real system. Demo Mode keeps its own sample members."
          />
        </SecondaryLayout>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Import members"
        subtitle="Bring members in from a spreadsheet. Nothing is added until an owner confirms."
        backHref="/members"
      />

      <SecondaryLayout menu={MEMBERS_MENU} basePath="/members">
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
          >
            {error}
          </p>
        ) : null}

        {applied ? (
          <div
            role="status"
            className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]"
          >
            <p className="font-semibold">
              Import completed: {applied.createdCount} created, {applied.skippedCount} skipped.
            </p>
            {applied.duplicateFile ? (
              <p className="mt-1 text-xs">This file was already imported, so nobody was added twice.</p>
            ) : null}
            <Link href="/members" className="mt-2 inline-block font-semibold underline">
              View members
            </Link>
          </div>
        ) : null}

        <form onSubmit={handlePreview} className="space-y-6">
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle>1. Choose a file</CardTitle>
              <Button type="button" size="sm" variant="secondary" onClick={downloadTemplate}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download template</span>
              </Button>
            </div>
            <label
              htmlFor="csv-file"
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void readFile(e.dataTransfer.files[0]);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center text-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--color-accent-text)]",
                dragging
                  ? "border-[var(--color-accent-text)] bg-[var(--color-accent-soft)]"
                  : "border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)]",
              )}
            >
              <FileUp className="h-6 w-6 text-[var(--color-text-secondary)]" aria-hidden="true" />
              <span className="font-semibold text-[var(--color-text-primary)]">
                {fileName ?? "Drop a CSV file here, or choose one"}
              </span>
              <span className="text-xs text-[var(--color-text-secondary)]">
                Each member needs a name, a mobile number and an email. Up to 5 MiB.
              </span>
              <input
                id="csv-file"
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={(e) => {
                  void readFile(e.target.files?.[0]);
                  // Choosing the same file again, after correcting it, must be noticed.
                  e.target.value = "";
                }}
              />
            </label>
            <details className="text-sm">
              <summary className="cursor-pointer font-medium text-[var(--color-accent-text)]">
                Paste the rows instead
              </summary>
              <label htmlFor="csv-text" className="sr-only">
                CSV text
              </label>
              <textarea
                id="csv-text"
                rows={6}
                value={csvText}
                onChange={(e) => {
                  startOver();
                  setChanges({});
                  setFileName(null);
                  setCsvText(e.target.value);
                }}
                placeholder={
                  "first_name,last_name,phone,email,legacy_reference\nAsha,Rao,9876500001,asha@example.com,LEG-01"
                }
                className="field mt-3 w-full"
              />
            </details>
          </Card>

          {file && columns ? (
            <Card className="space-y-4">
              <CardTitle>2. Match the columns</CardTitle>
              <ColumnMatching headers={file.headers} rows={file.rows} map={columns} onChange={chooseColumn} />
            </Card>
          ) : null}

          <Button type="submit" loading={submitting && !applyOpen} disabled={submitting || !online}>
            Check the rows
          </Button>
        </form>

        {preview ? (
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>3. Add the members</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Total rows: {preview.totalRows} · Valid: {preview.validRowCount} · Errors: {preview.errorCount}
                </p>
              </div>
              {can("members.import") ? (
                <Button
                  type="button"
                  disabled={preview.validRowCount === 0 || submitting}
                  onClick={() => setApplyOpen(true)}
                >
                  Import {preview.validRowCount} members
                </Button>
              ) : (
                <p className="text-xs font-medium text-[var(--color-warning-text)]">
                  An owner has to confirm the import.
                </p>
              )}
            </div>

            {preview.errors.length > 0 && file ? (
              <Button type="button" size="sm" variant="secondary" onClick={downloadRowsToFix}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download rows to fix</span>
              </Button>
            ) : null}
            {preview.errors.length > 0 ? (
              <TableRegion label="CSV validation errors table">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>What to fix</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.errors.map((err, idx) => (
                      <tr key={`${err.rowNumber}-${idx}`}>
                        <td>{err.rowNumber}</td>
                        <td className="text-[var(--color-danger-text)]">{err.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableRegion>
            ) : (
              <p className="text-sm text-[var(--color-success-text)]">Every row is ready to import.</p>
            )}
          </Card>
        ) : null}

        <ConfirmDialog
          open={applyOpen}
          onOpenChange={setApplyOpen}
          title="Import these members?"
          description="Every valid row becomes a member, except people already here with the same phone or old member number."
          consequence={`${preview?.validRowCount ?? 0} valid rows. ${preview?.errorCount ?? 0} rows with errors are left out.`}
          confirmLabel={`Confirm import (${preview?.validRowCount ?? 0} rows)`}
          destructive={false}
          onConfirm={() => void handleApply()}
        />
      </SecondaryLayout>
    </div>
  );
}
