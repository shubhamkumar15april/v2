"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { zonedTimestamp } from "@/shared/lib/zoned-time";
import {
  listReconciliationIncidents,
  resolveReconciliationIncident,
  runReconciliationCheck,
  type ReconciliationIncident,
} from "../api/reconciliation";

export default function ReconciliationScreen() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const timeZone = useBranchTimeZone();
  const [items, setItems] = useState<ReconciliationIncident[]>([]);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [runningCheck, setRunningCheck] = useState(false);
  const [resolvingSubmit, setResolvingSubmit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      setItems(await listReconciliationIncidents(apiFetch));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Reconciliation admin requires Owner role.");
    }
  }, [apiFetch, authenticated, demo]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void listReconciliationIncidents(apiFetch)
      .then((incidents) => {
        if (active) setItems(incidents);
      })
      .catch((err) => {
        if (active)
          setError(err instanceof ApiProblemError ? err.message : "Reconciliation admin requires Owner role.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  const handleRunCheck = async () => {
    if (runningCheck) return;
    setError(null);
    setFeedback(null);
    setRunningCheck(true);
    try {
      const detectedCount = await runReconciliationCheck(apiFetch);
      setFeedback(`Reconciliation scan complete (${detectedCount} new incident(s) detected).`);
      await load();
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
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to resolve incident.");
    } finally {
      setResolvingSubmit(false);
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Reconciliation" subtitle="Nightly checks that payments, invoices and stock add up" />
        <Card>
          <CardTitle>Reconciliation admin (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Financial and stock reconciliation incidents run in server mode.
          </p>
        </Card>
      </div>
    );
  }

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

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
        >
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]"
        >
          {feedback}
        </p>
      ) : null}

      {items.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No reconciliation incidents recorded.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((inc) => (
            <Card key={inc.id} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-mono text-sm font-semibold">{inc.category}</p>
                    <StatusBadge tone={inc.status === "resolved" ? "active" : "danger"} label={inc.status} />
                  </div>
                  <p className="text-xs text-[var(--color-text-secondary)]">
                    {inc.entityType}:{inc.entityId} · Detected {zonedTimestamp(inc.detectedAt, timeZone)}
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
                    className="min-h-11 min-w-0 flex-1 rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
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
      )}
    </div>
  );
}
