"use client";

import React, { useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

interface ImportErrorRow {
  rowNumber: number;
  message: string;
}

interface PreviewResponse {
  previewId: string;
  totalRows: number;
  validRowCount: number;
  errorCount: number;
  errors: ImportErrorRow[];
  expiresAt: string;
}

interface ApplyResponse {
  createdCount: number;
  skippedCount: number;
  duplicateFile: boolean;
}

export default function MemberCsvImportPage() {
  const demo = isDemoMode();
  const { user, online, getCsrfToken, apiFetch } = useSession();
  const [csvText, setCsvText] = useState("");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [applied, setApplied] = useState<ApplyResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError("CSV file exceeds the 5 MiB limit.");
      return;
    }
    setError(null);
    const text = await file.text();
    setCsvText(text);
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
      const headers = new Headers({ "Content-Type": "text/csv", Accept: "application/json" });
      const csrf = getCsrfToken();
      if (csrf) headers.set("X-CSRF-TOKEN", csrf);
      const res = await fetch("/api/v1/imports/members/preview", {
        method: "POST",
        credentials: "include",
        headers,
        body: csvText,
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { detail?: string; title?: string } | null;
        throw new Error(errBody?.detail ?? errBody?.title ?? `Preview failed (${res.status}).`);
      }
      const data = (await res.json()) as PreviewResponse;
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
      const { data } = await apiFetch<ApplyResponse>(`/api/v1/imports/${preview.previewId}/apply`, {
        method: "POST",
        idempotencyKey: `imp-apply-${preview.previewId}`,
        body: { confirm: true, expectedValidRowCount: preview.validRowCount },
      });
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
      <Card>
        <CardTitle>Member CSV Import (Demo)</CardTitle>
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
          Two-stage CSV import preview and Owner-confirmed apply runs in server mode.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Member CSV Import"
        subtitle="Preview rows with zero writes before Owner confirmation"
        actions={
          <Button asChild variant="secondary">
            <Link href="/members">Back to members</Link>
          </Button>
        }
      />

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}

      {applied ? (
        <div role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-4 text-sm text-[var(--color-success-text)]">
          <p className="font-semibold">
            Import completed: {applied.createdCount} created, {applied.skippedCount} skipped.
          </p>
          {applied.duplicateFile ? <p className="mt-1 text-xs">Identical CSV file was already applied; zero duplicates added.</p> : null}
        </div>
      ) : null}

      <Card>
        <CardTitle className="mb-3">1. Upload or paste CSV (max 5 MiB)</CardTitle>
        <form onSubmit={handlePreview} className="space-y-4">
          <div>
            <label htmlFor="csv-file" className="mb-1 block text-xs font-medium">
              CSV file (columns: first_name, last_name, phone, email, notes, legacy_reference)
            </label>
            <input
              id="csv-file"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void handleFileChange(e)}
              className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="csv-text" className="mb-1 block text-xs font-medium">
              CSV payload preview / paste
            </label>
            <textarea
              id="csv-text"
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={"first_name,last_name,phone,email,legacy_reference\nAsha,Rao,9876500001,asha@example.com,LEG-01"}
              className="w-full rounded-md border border-[var(--color-border)] px-3 py-2 font-mono text-xs"
            />
          </div>
          <Button type="submit" disabled={submitting || !online}>
            {submitting ? "Validating..." : "Run preview (zero writes)"}
          </Button>
        </form>
      </Card>

      {preview ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>2. Validation Summary</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Total rows: {preview.totalRows} · Valid: {preview.validRowCount} · Errors: {preview.errorCount}
              </p>
            </div>
            {user?.role === "owner" ? (
              <Button type="button" disabled={preview.validRowCount === 0 || submitting} onClick={() => setApplyOpen(true)}>
                Apply {preview.validRowCount} valid rows
              </Button>
            ) : (
              <p className="text-xs font-medium text-[var(--color-warning-text)]">Owner confirmation required to apply import.</p>
            )}
          </div>

          {preview.errors.length > 0 ? (
            <div tabIndex={0} role="region" aria-label="CSV validation errors table" className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                    <th className="py-2 pr-3">Row</th>
                    <th className="py-2">Validation error</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.errors.map((err, idx) => (
                    <tr key={`${err.rowNumber}-${idx}`} className="border-b border-[var(--color-border)]">
                      <td className="py-2 pr-3 font-mono">{err.rowNumber}</td>
                      <td className="py-2 text-[var(--color-danger-text)]">{err.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-[var(--color-success-text)]">All rows validated cleanly with zero errors.</p>
          )}
        </Card>
      ) : null}

      <ConfirmDialog
        open={applyOpen}
        onOpenChange={setApplyOpen}
        title="Confirm member CSV import"
        description="This will create new active member records for all valid rows not already present by phone or legacy reference."
        consequence={`Exact import count: ${preview?.validRowCount ?? 0} valid rows (${preview?.errorCount ?? 0} invalid rows excluded).`}
        confirmLabel={`Confirm import (${preview?.validRowCount ?? 0} rows)`}
        destructive={false}
        onConfirm={() => void handleApply()}
      />
    </div>
  );
}

