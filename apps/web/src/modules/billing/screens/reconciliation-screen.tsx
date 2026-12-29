"use client";

import React, { useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { useApiPages } from "@/shared/api/use-api-read";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import {
  listReconciliationIncidents,
  resolveReconciliationIncident,
  runReconciliationCheck,
} from "../api/reconciliation";
import { formatStatus, formatDateTime } from "@/shared/lib/format";
import { DemoData } from "@/shared/auth/demo-data";
import { Notice } from "@/shared/ui/notice";
import { EmptyState } from "@/shared/ui/empty-state";
import { Toast } from "@/shared/ui/toast";
import { SkeletonCards } from "@/shared/ui/skeleton";
import { ShieldCheck } from "lucide-react";

function ReconciliationView() {
  const { apiFetch } = useSession();
  const timeZone = useBranchTimeZone();
  const incidents = useApiPages(
    "reconciliation-incidents",
    listReconciliationIncidents,
    "Reconciliation admin requires Owner role.",
  );
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [runningCheck, setRunningCheck] = useState(false);
  const [resolvingSubmit, setResolvingSubmit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleRunCheck = async () => {
    if (runningCheck) return;
    setError(null);
    setFeedback(null);
    setRunningCheck(true);
    try {
      const detectedCount = await runReconciliationCheck(apiFetch);
      setFeedback(`Reconciliation scan complete (${detectedCount} new incident(s) detected).`);
      await incidents.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to run reconciliation check.");
    } finally {
      setRunningCheck(false);
    }
  };

  const handleResolve = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    if (resolvingSubmit) return;
    setError(null);
    setFeedback(null);
    setResolvingSubmit(true);
    try {
      await resolveReconciliationIncident(apiFetch, id, resolutionNote.trim());
      setResolvingId(null);
      setResolutionNote("");
      setFeedback("Incident resolved.");
      await incidents.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to resolve incident.");
    } finally {
      setResolvingSubmit(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reconciliation"
        subtitle="Nightly checks that payments, invoices and stock add up"
        actions={
          <Button type="button" disabled={runningCheck} onClick={() => void handleRunCheck()}>
            {runningCheck ? "Running…" : "Run check now"}
          </Button>
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      <ReadSection
        read={incidents}
        label="reconciliation incidents"
        placeholder={<SkeletonCards label="reconciliation incidents" cards={2} className="@5xl:grid-cols-2" />}
      >
        {({ items }) =>
          items.length === 0 ? (
            <EmptyState icon={ShieldCheck} title="No reconciliation incidents recorded." />
          ) : (
            <div className="grid items-start gap-5 @5xl:grid-cols-2">
              {items.map((inc) => (
                <Card key={inc.id} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold">{formatStatus(inc.category)}</p>
                        <StatusBadge
                          tone={inc.status === "resolved" ? "active" : "danger"}
                          label={formatStatus(inc.status)}
                        />
                      </div>
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        {formatStatus(inc.entityType)} {inc.entityId} · Detected{" "}
                        {formatDateTime(inc.detectedAt, timeZone)}
                      </p>
                    </div>
                    {inc.status === "open" ? (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setResolutionNote("");
                          setResolvingId(inc.id);
                        }}
                      >
                        Resolve
                      </Button>
                    ) : null}
                  </div>

                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="Incident details"
                    className="overflow-x-auto rounded bg-[var(--color-bg-subtle)] p-2.5 text-xs"
                  >
                    {(() => {
                      try {
                        const parsed = JSON.parse(inc.detailsJson) as Record<string, unknown>;
                        const entries = Object.entries(parsed).filter(([, v]) => v !== null && v !== undefined);
                        if (entries.length === 0)
                          return <span className="text-[var(--color-text-secondary)]">No additional details.</span>;
                        return (
                          <dl className="flex flex-wrap gap-x-4 gap-y-1">
                            {entries.map(([k, v]) => (
                              <div key={k} className="flex gap-1.5">
                                <dt className="font-medium text-[var(--color-text-secondary)]">{k}:</dt>
                                <dd className="font-mono text-[var(--color-text-primary)]">
                                  {typeof v === "object" ? JSON.stringify(v) : String(v)}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        );
                      } catch {
                        return <span className="font-mono">{inc.detailsJson}</span>;
                      }
                    })()}
                  </div>
                  {inc.resolutionNote ? (
                    <p className="text-xs text-[var(--color-success-text)]">Resolution: {inc.resolutionNote}</p>
                  ) : null}

                  {resolvingId === inc.id ? (
                    <form
                      onSubmit={(e) => void handleResolve(e, inc.id)}
                      className="flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-3"
                    >
                      <label htmlFor={`res-${inc.id}`} className="sr-only">
                        Resolution note
                      </label>
                      <input
                        id={`res-${inc.id}`}
                        required
                        value={resolutionNote}
                        onChange={(e) => setResolutionNote(e.target.value)}
                        placeholder="Document corrective action or adjustment reference"
                        className="field min-w-0 flex-1"
                      />
                      <Button type="submit" disabled={resolvingSubmit}>
                        {resolvingSubmit ? "Resolving…" : "Confirm resolve"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={resolvingSubmit}
                        onClick={() => {
                          setResolvingId(null);
                          setResolutionNote("");
                        }}
                      >
                        Cancel
                      </Button>
                    </form>
                  ) : null}
                </Card>
              ))}
            </div>
          )
        }
      </ReadSection>
      <LoadMore read={incidents} label="Load older incidents" />
    </div>
  );
}

export default function ReconciliationScreen() {
  return (
    <DemoData>
      <ReconciliationView />
    </DemoData>
  );
}
