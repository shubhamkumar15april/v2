"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock, Cpu, DownloadCloud, RefreshCw, ShieldCheck, Terminal, Trash2, UserPlus, Users, XCircle } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { MemberCombobox } from "@/components/members/member-combobox";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

interface BiometricConnectorView {
  provider: string;
  baseUrl: string;
  apiKeyMask: string;
  allowLanHttp: boolean;
  enabled: boolean;
  lastTestedAt: string | null;
  lastError: string | null;
  version: number;
  updatedAt: string;
}

interface BiometricDeviceView {
  id: string;
  vendorDeviceId: number | null;
  serialNumber: string;
  deviceName: string;
  deviceIp: string | null;
  status: string;
  userCount: number;
  faceCount: number;
  fingerCount: number;
  lastConnectedAt: string | null;
  lastLogAt: string | null;
  lastSyncedAt: string;
  revokedAt: string | null;
}

interface BiometricCommandView {
  CommandId: number;
  SerialNumber: string;
  TransferToDevice: string | null;
  DeviceName: string | null;
  Executed: boolean;
  CreatedOn: string | null;
  ExecutedOn: string | null;
  CommandData: string | null;
  UserID: string | null;
}

interface BiometricMappingView {
  id: string;
  memberId: string;
  memberCode: string;
  memberName: string;
  memberStatus: string;
  accessStatus: string;
  deviceSerial: string;
  deviceName: string | null;
  externalUserId: string;
  cardNumber: string | null;
  accessFrom: string | null;
  accessTo: string | null;
  syncStatus: string;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface BiometricDeviceUserView {
  RowID: number | null;
  Name: string;
  UserID: string;
  DeviceID: string;
  AccesstimeFrom: string | null;
  AccesstimeTo: string | null;
  UpdatedOn: string | null;
  hasFaceTemplate: boolean;
  faceTemplateBytes: number;
}

interface BiometricPunchView {
  id: string;
  deviceSerial: string;
  deviceName: string | null;
  externalUserId: string;
  punchTimeRaw: string;
  punchAt: string;
  verifyMode: string | null;
  memberId: string | null;
  memberCode: string | null;
  memberName: string | null;
  attendanceId: string | null;
  ingestStatus: string;
}

export function BiometricSettingsPanel({ onChanged }: { onChanged?: () => void }) {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const isOwner = user?.role === "owner";

  const [connector, setConnector] = useState<BiometricConnectorView | null>(null);
  const [devices, setDevices] = useState<BiometricDeviceView[]>([]);
  const [commands, setCommands] = useState<BiometricCommandView[]>([]);
  const [commandsLoaded, setCommandsLoaded] = useState(false);
  const [executedFilter, setExecutedFilter] = useState<"false" | "true">("false");

  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [allowLanHttp, setAllowLanHttp] = useState(false);
  const [enabled, setEnabled] = useState(true);

  const [loading, setLoading] = useState(!demo);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [busySerial, setBusySerial] = useState<string | null>(null);
  const [mappings, setMappings] = useState<BiometricMappingView[]>([]);
  const [enrollMemberId, setEnrollMemberId] = useState("");
  const [enrollSerial, setEnrollSerial] = useState("");
  const [enrollExternalId, setEnrollExternalId] = useState("");
  const [enrollCard, setEnrollCard] = useState("");
  const [enrolling, setEnrolling] = useState(false);
  const [busyMappingId, setBusyMappingId] = useState<string | null>(null);
  const [deviceUsers, setDeviceUsers] = useState<BiometricDeviceUserView[]>([]);
  const [deviceUsersLoaded, setDeviceUsersLoaded] = useState(false);
  const [lookupSerial, setLookupSerial] = useState("");
  const [lookupUserId, setLookupUserId] = useState("");
  const [lookingUpUsers, setLookingUpUsers] = useState(false);
  const [punchFromDate, setPunchFromDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [punchToDate, setPunchToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [punchSerial, setPunchSerial] = useState("");
  const [ingestingPunches, setIngestingPunches] = useState(false);
  const [punches, setPunches] = useState<BiometricPunchView[]>([]);
  const [punchFilter, setPunchFilter] = useState<"needs_review" | "admitted" | "all">("needs_review");
  const [resolvingPunchId, setResolvingPunchId] = useState<string | null>(null);
  const [assignMemberByPunch, setAssignMemberByPunch] = useState<Record<string, string>>({});
  const [overrideReasonByPunch, setOverrideReasonByPunch] = useState<Record<string, string>>({});
  const [reconcilingAll, setReconcilingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadState = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      const [{ data }, mappingsRes, punchesRes] = await Promise.all([
        apiFetch<{
          connector: BiometricConnectorView | null;
          devices: BiometricDeviceView[];
        }>("/api/v1/integrations/biometrics"),
        apiFetch<{ items: BiometricMappingView[] }>("/api/v1/integrations/biometrics/mappings").catch(() => ({
          data: { items: [] as BiometricMappingView[] },
        })),
        apiFetch<{ items: BiometricPunchView[] }>(`/api/v1/integrations/biometrics/punches?status=${punchFilter}`).catch(() => ({
          data: { items: [] as BiometricPunchView[] },
        })),
      ]);
      setConnector(data.connector);
      setDevices(data.devices);
      setMappings(mappingsRes.data.items);
      setPunches(punchesRes.data.items);
      if (data.connector) {
        setBaseUrl(data.connector.baseUrl);
        setAllowLanHttp(data.connector.allowLanHttp);
        setEnabled(data.connector.enabled);
      }
      const activeDevs = data.devices.filter((d) => !d.revokedAt);
      if (activeDevs.length > 0 && (!enrollSerial || !activeDevs.some((d) => d.serialNumber === enrollSerial))) {
        setEnrollSerial(activeDevs[0]!.serialNumber);
      } else if (activeDevs.length === 0) {
        setEnrollSerial("");
      }
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load biometric connector.");
    } finally {
      setLoading(false);
    }
  }, [apiFetch, authenticated, demo, enrollSerial, punchFilter]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void Promise.all([
      apiFetch<{
        connector: BiometricConnectorView | null;
        devices: BiometricDeviceView[];
      }>("/api/v1/integrations/biometrics"),
      apiFetch<{ items: BiometricMappingView[] }>("/api/v1/integrations/biometrics/mappings").catch(() => ({
        data: { items: [] as BiometricMappingView[] },
      })),
      apiFetch<{ items: BiometricPunchView[] }>(`/api/v1/integrations/biometrics/punches?status=${punchFilter}`).catch(() => ({
        data: { items: [] as BiometricPunchView[] },
      })),
    ])
      .then(([{ data }, mappingsRes, punchesRes]) => {
        if (!active) return;
        setConnector(data.connector);
        setDevices(data.devices);
        setMappings(mappingsRes.data.items);
        setPunches(punchesRes.data.items);
        if (data.connector) {
          setBaseUrl(data.connector.baseUrl);
          setAllowLanHttp(data.connector.allowLanHttp);
          setEnabled(data.connector.enabled);
        }
        const activeDevs = data.devices.filter((d) => !d.revokedAt);
        if (activeDevs.length > 0) {
          setEnrollSerial((prev) =>
            prev && activeDevs.some((d) => d.serialNumber === prev) ? prev : activeDevs[0]!.serialNumber,
          );
        } else {
          setEnrollSerial("");
        }
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiProblemError ? err.message : "Failed to load biometric connector.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, punchFilter]);

  const handleSaveConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setSaving(true);
    try {
      const { data } = await apiFetch<{
        connector: BiometricConnectorView | null;
        devices: BiometricDeviceView[];
      }>("/api/v1/integrations/biometrics", {
        method: "PUT",
        body: {
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim() || null,
          allowLanHttp,
          enabled,
        },
      });
      setConnector(data.connector);
      setDevices(data.devices);
      setApiKey("");
      setFeedback("TimeWatch iDMS gateway configuration saved and API key encrypted.");
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to save biometric connector.");
    } finally {
      setSaving(false);
    }
  };

  const handleSyncDevices = async () => {
    setError(null);
    setFeedback(null);
    setSyncing(true);
    try {
      const { data } = await apiFetch<{
        message: string;
        syncedCount: number;
        devices: BiometricDeviceView[];
      }>("/api/v1/integrations/biometrics/devices/sync", { method: "POST" });
      setDevices(data.devices);
      setFeedback(`Synced ${data.syncedCount} TimeWatch device(s): ${data.message}`);
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Could not sync devices from iDMS.");
      void loadState();
    } finally {
      setSyncing(false);
    }
  };

  const handleSyncTime = async (serial: string) => {
    setError(null);
    setFeedback(null);
    setBusySerial(serial);
    try {
      const { data } = await apiFetch<{ message: string }>(
        `/api/v1/integrations/biometrics/devices/${encodeURIComponent(serial)}/sync-time`,
        { method: "POST" },
      );
      setFeedback(`Time sync queued for ${serial}: ${data.message}`);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : `Failed to sync time on ${serial}.`);
    } finally {
      setBusySerial(null);
    }
  };

  const handlePullLogs = async (serial: string) => {
    setError(null);
    setFeedback(null);
    setBusySerial(serial);
    try {
      const { data } = await apiFetch<{ message: string }>(
        `/api/v1/integrations/biometrics/devices/${encodeURIComponent(serial)}/pull-logs`,
        { method: "POST", body: {} },
      );
      setFeedback(`Log pull command queued for ${serial}: ${data.message}`);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : `Failed to queue log pull on ${serial}.`);
    } finally {
      setBusySerial(null);
    }
  };

  const handleLoadCommands = async (executed: "false" | "true") => {
    setError(null);
    setExecutedFilter(executed);
    try {
      const { data } = await apiFetch<{ items: BiometricCommandView[] }>(
        `/api/v1/integrations/biometrics/commands?executed=${executed}`,
      );
      setCommands(data.items);
      setCommandsLoaded(true);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to inspect device command queue.");
    }
  };

  const handleEnrollMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollMemberId || !enrollSerial) return;
    setError(null);
    setFeedback(null);
    setEnrolling(true);
    try {
      const { data } = await apiFetch<{
        mapping: BiometricMappingView;
        synced: boolean;
        activeAccess: boolean;
      }>("/api/v1/integrations/biometrics/mappings", {
        method: "POST",
        body: {
          memberId: enrollMemberId,
          serial: enrollSerial,
          ...(enrollExternalId.trim() ? { externalUserId: enrollExternalId.trim() } : {}),
          ...(enrollCard.trim() ? { cardNumber: enrollCard.trim() } : {}),
        },
      });
      setMappings((prev) => [data.mapping, ...prev.filter((m) => m.id !== data.mapping.id)]);
      setEnrollMemberId("");
      setEnrollExternalId("");
      setEnrollCard("");
      setFeedback(
        data.activeAccess
          ? `Enrolled member onto ${data.mapping.deviceSerial} with active membership dates.`
          : `Linked member on ${data.mapping.deviceSerial} (access suspended until membership is active).`,
      );
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to enroll member onto device.");
      void loadState();
    } finally {
      setEnrolling(false);
    }
  };

  const handleResyncMapping = async (mappingId: string) => {
    setError(null);
    setFeedback(null);
    setBusyMappingId(mappingId);
    try {
      const { data } = await apiFetch<{ mapping: BiometricMappingView }>(
        `/api/v1/integrations/biometrics/mappings/${mappingId}/resync`,
        { method: "POST" },
      );
      setMappings((prev) => prev.map((m) => (m.id === mappingId ? data.mapping : m)));
      setFeedback(`Re-synced ${data.mapping.memberName} on ${data.mapping.deviceSerial} (${data.mapping.syncStatus}).`);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to re-sync member access.");
      void loadState();
    } finally {
      setBusyMappingId(null);
    }
  };

  const handleRemoveMapping = async (mappingId: string, force = false) => {
    setError(null);
    setFeedback(null);
    setBusyMappingId(mappingId);
    try {
      await apiFetch(`/api/v1/integrations/biometrics/mappings/${mappingId}${force ? "?force=true" : ""}`, {
        method: "DELETE",
      });
      setMappings((prev) => prev.filter((m) => m.id !== mappingId));
      setFeedback(force ? "Removed mapping locally." : "Deleted user from device and removed mapping.");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to remove member from device.");
    } finally {
      setBusyMappingId(null);
    }
  };

  const handleLookupDeviceUsers = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLookingUpUsers(true);
    try {
      const { data } = await apiFetch<{ message: string; items: BiometricDeviceUserView[] }>(
        "/api/v1/integrations/biometrics/device-users",
        {
          method: "POST",
          body: {
            ...(lookupSerial.trim() ? { serial: lookupSerial.trim() } : {}),
            ...(lookupUserId.trim() ? { externalUserId: lookupUserId.trim() } : {}),
          },
        },
      );
      setDeviceUsers(data.items);
      setDeviceUsersLoaded(true);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to query device user directory.");
    } finally {
      setLookingUpUsers(false);
    }
  };

  const handleIngestPunches = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setIngestingPunches(true);
    try {
      const { data } = await apiFetch<{
        fetched: number;
        inserted: number;
        replayedSkipped: number;
        admitted: number;
        needsReview: number;
        cooldownDuplicates: number;
      }>("/api/v1/integrations/biometrics/punches/ingest", {
        method: "POST",
        body: {
          fromDate: punchFromDate,
          toDate: punchToDate,
          ...(punchSerial ? { serial: punchSerial } : {}),
        },
      });
      setFeedback(
        `Fetched ${data.fetched} punch(es): ${data.admitted} admitted to Attendance, ${data.needsReview} queued for review, ${data.replayedSkipped} replay(s) skipped.`,
      );
      void loadState();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to ingest biometric punches.");
    } finally {
      setIngestingPunches(false);
    }
  };

  const handleResolvePunch = async (
    punch: BiometricPunchView,
    action: "assign_and_admit" | "admit_override" | "dismiss",
  ) => {
    setError(null);
    setFeedback(null);
    setResolvingPunchId(punch.id);
    try {
      const memberId = assignMemberByPunch[punch.id] || punch.memberId || undefined;
      const reason = overrideReasonByPunch[punch.id]?.trim();
      await apiFetch(`/api/v1/integrations/biometrics/punches/${punch.id}/resolve`, {
        method: "POST",
        body: {
          action,
          ...(memberId ? { memberId } : {}),
          ...(reason ? { reason } : {}),
        },
      });
      setPunches((prev) => prev.filter((p) => p.id !== punch.id));
      setFeedback(
        action === "dismiss"
          ? `Dismissed biometric punch from ${punch.externalUserId}.`
          : `Recorded biometric attendance entry for ${punch.memberName ?? punch.externalUserId}.`,
      );
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Could not resolve biometric punch.");
    } finally {
      setResolvingPunchId(null);
    }
  };

  const handleToggleDeviceRevoke = async (dev: BiometricDeviceView) => {
    setError(null);
    setFeedback(null);
    setBusySerial(dev.serialNumber);
    try {
      const action = dev.revokedAt ? "reinstate" : "revoke";
      await apiFetch(`/api/v1/integrations/biometrics/devices/${encodeURIComponent(dev.serialNumber)}/${action}`, {
        method: "POST",
        ...(action === "revoke" ? { body: { reason: "Revoked by Owner in Settings" } } : {}),
      });
      setFeedback(
        dev.revokedAt
          ? `Reinstated terminal ${dev.serialNumber}. Re-sync members to restore access.`
          : `Revoked terminal ${dev.serialNumber}. Punches and enrollment sync are now blocked.`,
      );
      void loadState();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update terminal credential state.");
    } finally {
      setBusySerial(null);
    }
  };

  const handleReconcileAll = async () => {
    setError(null);
    setFeedback(null);
    setReconcilingAll(true);
    try {
      const { data } = await apiFetch<{ total: number; synced: number; failed: number }>(
        "/api/v1/integrations/biometrics/reconcile-all",
        { method: "POST" },
      );
      setFeedback(
        `Reconciled ${data.total} member-device mapping(s): ${data.synced} converged, ${data.failed} failed.`,
      );
      void loadState();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Reconciliation sweep failed.");
    } finally {
      setReconcilingAll(false);
    }
  };

  if (demo) {
    return (
      <Card className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
            <CardTitle>Biometric Access Gateway</CardTitle>
          </div>
          <StatusBadge tone="neutral" label="Server Mode only" />
        </div>
        <p className="text-xs text-[var(--color-text-secondary)]">
          Biometric hardware integration never simulates live devices in Demo Mode. Configure your TimeWatch iDMS
          gateway URL and encrypted X-Api-Key in Server Mode.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
            <div>
              <CardTitle>Biometric Access Gateway (TimeWatch iDMS)</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Connects securely to your attendance terminals via HTTPS tunnel or local LAN bridge using encrypted gateway credentials.
              </p>
            </div>
          </div>
          <StatusBadge
            tone={connector?.enabled ? (connector.lastError ? "warning" : "active") : "neutral"}
            label={connector?.enabled ? (connector.lastError ? "Needs attention" : "Configured") : "Not connected"}
          />
        </div>

        {error ? (
          <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-xs text-[var(--color-danger-text)]">
            {error}
          </p>
        ) : null}
        {feedback ? (
          <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-xs text-[var(--color-success-text)]">
            {feedback}
          </p>
        ) : null}

        {loading ? (
          <div className="h-28 animate-pulse rounded-xl bg-[var(--color-bg-subtle)]" />
        ) : (
          <form onSubmit={handleSaveConnector} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="bio-base-url" className="mb-1 block text-xs font-medium">
                  TimeWatch iDMS Base URL (required)
                </label>
                <input
                  id="bio-base-url"
                  required
                  type="url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  disabled={!isOwner}
                  placeholder="https://idms.yourgym.com or http://192.168.1.66:8001"
                  className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="bio-api-key" className="mb-1 block text-xs font-medium">
                  X-Api-Key Secret {connector ? `(saved: ${connector.apiKeyMask} — leave blank to keep)` : "(required)"}
                </label>
                <input
                  id="bio-api-key"
                  type="password"
                  autoComplete="new-password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  disabled={!isOwner}
                  required={!connector}
                  placeholder={connector ? "Enter a new gateway key (min 12 chars)…" : "Enter your TimeWatch X-Api-Key (min 12 chars)…"}
                  className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs">
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-medium text-[var(--color-text-primary)]">
                <input
                  type="checkbox"
                  checked={allowLanHttp}
                  disabled={!isOwner}
                  onChange={(e) => setAllowLanHttp(e.target.checked)}
                />
                <span>Allow plaintext HTTP for private LAN gateway (Node.js self-hosted bridge only)</span>
              </label>

              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-medium text-[var(--color-text-primary)]">
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={!isOwner}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                <span>Connector enabled</span>
              </label>
            </div>

            {connector?.lastError ? (
              <p className="text-xs text-[var(--color-warning-text)]">
                Last gateway error: {connector.lastError}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {isOwner ? (
                <Button type="submit" loading={saving}>
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{connector ? "Update gateway settings" : "Save & encrypt gateway"}</span>
                </Button>
              ) : (
                <span className="text-xs text-[var(--color-text-secondary)]">Only Owners can update gateway secrets.</span>
              )}

              {connector?.enabled ? (
                <Button type="button" variant="secondary" loading={syncing} onClick={() => void handleSyncDevices()}>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Sync Devices</span>
                </Button>
              ) : null}
            </div>
          </form>
        )}
      </Card>

      {connector?.enabled ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Synced Biometric Terminals ({devices.length})</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Connected biometric terminals with per-device clock synchronization, log pull, and credential revocation controls.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleLoadCommands("false")}>
                <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pending commands</span>
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleLoadCommands("true")}>
                <span>Executed commands</span>
              </Button>
            </div>
          </div>

          {devices.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--color-border)] p-4 text-center text-xs text-[var(--color-text-secondary)]">
              No devices cached yet. Click <strong>Sync Devices</strong> above to discover terminals.
            </p>
          ) : (
            <div className="space-y-2.5">
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-[var(--color-text-primary)]">{dev.deviceName}</p>
                      <StatusBadge
                        tone={dev.status.toLowerCase() === "online" ? "active" : "warning"}
                        label={dev.status}
                      />
                    </div>
                    <p className="mt-1 font-mono text-xs text-[var(--color-text-secondary)]">
                      {dev.serialNumber} {dev.deviceIp ? `· ${dev.deviceIp}` : ""}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] tabular-nums">
                      Users: {dev.userCount} · Faces: {dev.faceCount} · Fingers: {dev.fingerCount}
                      {dev.lastLogAt ? ` · Last punch: ${dev.lastLogAt}` : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={busySerial === dev.serialNumber}
                      onClick={() => void handleSyncTime(dev.serialNumber)}
                    >
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Sync Time</span>
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={busySerial === dev.serialNumber}
                      onClick={() => void handlePullLogs(dev.serialNumber)}
                    >
                      <DownloadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pull Logs</span>
                    </Button>
                    {isOwner ? (
                      <Button
                        type="button"
                        variant={dev.revokedAt ? "secondary" : "danger"}
                        size="sm"
                        loading={busySerial === dev.serialNumber}
                        onClick={() => void handleToggleDeviceRevoke(dev)}
                      >
                        <span>{dev.revokedAt ? "Reinstate" : "Revoke"}</span>
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}

          {commandsLoaded ? (
            <div className="space-y-2 border-t border-[var(--color-border)] pt-3">
              <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                Device Command Queue ({executedFilter === "true" ? "Executed" : "Pending"}: {commands.length})
              </p>
              {commands.length === 0 ? (
                <p className="text-xs text-[var(--color-text-secondary)]">No commands in this queue.</p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {commands.slice(0, 20).map((cmd) => (
                    <li
                      key={cmd.CommandId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2"
                    >
                      <span className="font-mono font-medium text-[var(--color-text-primary)]">
                        #{cmd.CommandId} · {cmd.SerialNumber} · {cmd.CommandData ?? "command"}
                      </span>
                      <span className="text-[var(--color-text-secondary)] tabular-nums">
                        {cmd.Executed ? `Executed ${cmd.ExecutedOn ?? ""}` : `Queued ${cmd.CreatedOn ?? ""}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </Card>
      ) : null}

      {connector?.enabled ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
              <div>
                <CardTitle>Member Access Sync</CardTitle>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  Link members to hardware terminals. Active membership dates automatically grant terminal access; freeze, expiry, cancel, or anonymization automatically revoke access.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone="neutral" label={`${mappings.length} linked`} />
              <Button type="button" variant="secondary" size="sm" loading={reconcilingAll} onClick={() => void handleReconcileAll()}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reconcile All Access</span>
              </Button>
            </div>
          </div>

          <form onSubmit={handleEnrollMapping} className="grid gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60 p-3.5 sm:grid-cols-2">
            <MemberCombobox
              id="bio-enroll-member"
              label="Member to enroll (required)"
              value={enrollMemberId}
              onChange={(id, opt) => {
                setEnrollMemberId(id);
                if (opt?.memberCode && !enrollExternalId) {
                  setEnrollExternalId(opt.memberCode);
                }
              }}
              required
            />
            <div>
              <label htmlFor="bio-enroll-serial" className="mb-1 block text-xs font-medium">
                Target device (required)
              </label>
              <select
                id="bio-enroll-serial"
                value={enrollSerial}
                required
                onChange={(e) => setEnrollSerial(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-sm"
              >
                {devices.filter((d) => !d.revokedAt).length === 0 ? (
                  <option value="">No active (non-revoked) devices available</option>
                ) : (
                  devices
                    .filter((d) => !d.revokedAt)
                    .map((d) => (
                      <option key={d.id} value={d.serialNumber}>
                        {d.deviceName} ({d.serialNumber})
                      </option>
                    ))
                )}
              </select>
            </div>
            <div>
              <label htmlFor="bio-enroll-userid" className="mb-1 block text-xs font-medium">
                Device UserID (defaults to member code)
              </label>
              <input
                id="bio-enroll-userid"
                value={enrollExternalId}
                onChange={(e) => setEnrollExternalId(e.target.value)}
                placeholder="e.g. FG-0001 or 9004"
                className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-sm"
              />
            </div>
            <div>
              <label htmlFor="bio-enroll-card" className="mb-1 block text-xs font-medium">
                RFID Card Number (optional)
              </label>
              <input
                id="bio-enroll-card"
                value={enrollCard}
                onChange={(e) => setEnrollCard(e.target.value)}
                placeholder="Optional card serial"
                className="min-h-11 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <Button
                type="submit"
                loading={enrolling}
                disabled={!enrollMemberId || !enrollSerial || devices.filter((d) => !d.revokedAt).length === 0}
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                <span>Enroll &amp; Sync Access Window</span>
              </Button>
            </div>
          </form>

          {mappings.length === 0 ? (
            <p className="text-xs text-[var(--color-text-secondary)]">
              No member-device links configured yet. Enroll a member above to push their access dates to a terminal.
            </p>
          ) : (
            <div className="space-y-2">
              {mappings.map((mp) => (
                <div
                  key={mp.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                        {mp.memberName} ({mp.memberCode})
                      </p>
                      <StatusBadge
                        tone={mp.syncStatus === "synced" ? "active" : mp.syncStatus === "failed" ? "danger" : "warning"}
                        label={mp.syncStatus}
                      />
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                      Device: <span className="font-mono">{mp.deviceSerial}</span> · Device ID:{" "}
                      <span className="font-mono">{mp.externalUserId}</span>
                      {mp.cardNumber ? ` · Card: ${mp.cardNumber}` : ""}
                      {mp.accessTo ? ` · Valid thru ${mp.accessTo.slice(0, 10)}` : " · Suspended"}
                    </p>
                    {mp.lastError ? (
                      <p className="mt-0.5 text-xs text-[var(--color-danger-text)]">{mp.lastError}</p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={busyMappingId === mp.id}
                      onClick={() => void handleResyncMapping(mp.id)}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Re-sync</span>
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      loading={busyMappingId === mp.id}
                      onClick={() => void handleRemoveMapping(mp.id, false)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleLookupDeviceUsers} className="space-y-2 border-t border-[var(--color-border)] pt-3">
            <p className="text-xs font-semibold text-[var(--color-text-primary)]">
              Inspect Device Directory (biometric templates redacted)
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-44 flex-1">
                <label htmlFor="bio-lookup-serial" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                  Device Serial
                </label>
                <input
                  id="bio-lookup-serial"
                  value={lookupSerial}
                  onChange={(e) => setLookupSerial(e.target.value)}
                  placeholder="Optional serial"
                  className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-xs"
                />
              </div>
              <div className="min-w-40 flex-1">
                <label htmlFor="bio-lookup-user" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                  External UserID
                </label>
                <input
                  id="bio-lookup-user"
                  value={lookupUserId}
                  onChange={(e) => setLookupUserId(e.target.value)}
                  placeholder="Optional UserID"
                  className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-xs"
                />
              </div>
              <Button type="submit" variant="secondary" size="sm" loading={lookingUpUsers} disabled={!lookupSerial && !lookupUserId}>
                Query Device Users
              </Button>
            </div>
            {deviceUsersLoaded ? (
              deviceUsers.length === 0 ? (
                <p className="text-xs text-[var(--color-text-secondary)]">No matching users returned from device.</p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {deviceUsers.slice(0, 20).map((u, idx) => (
                    <li
                      key={`${u.DeviceID}-${u.UserID}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-1.5"
                    >
                      <span className="font-mono">
                        {u.UserID} ({u.Name || "Unnamed"}) · {u.DeviceID}
                      </span>
                      <span className="text-[var(--color-text-secondary)]">
                        {u.hasFaceTemplate ? `Face template on file (${u.faceTemplateBytes}B redacted)` : "No face template"}
                      </span>
                    </li>
                  ))}
                </ul>
              )
            ) : null}
          </form>
        </Card>
      ) : null}

      {connector?.enabled ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Attendance Punch Sync &amp; Review Queue</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Pulls hardware attendance punches with replay protection, clock-skew validation, cooldown filtering, and exception review.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(["needs_review", "admitted", "all"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setPunchFilter(tab)}
                  className={`min-h-8 rounded-full px-3 text-xs font-medium transition-colors ${punchFilter === tab
                    ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]"
                    : "border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]"
                    }`}
                >
                  {tab === "needs_review" ? "Needs review" : tab === "admitted" ? "Admitted" : "All"}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleIngestPunches} className="grid gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60 p-3.5 sm:grid-cols-4">
            <div>
              <label htmlFor="bio-punch-from" className="mb-1 block text-xs font-medium">
                From Date
              </label>
              <input
                id="bio-punch-from"
                type="date"
                required
                value={punchFromDate}
                onChange={(e) => setPunchFromDate(e.target.value)}
                className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs"
              />
            </div>
            <div>
              <label htmlFor="bio-punch-to" className="mb-1 block text-xs font-medium">
                To Date
              </label>
              <input
                id="bio-punch-to"
                type="date"
                required
                value={punchToDate}
                onChange={(e) => setPunchToDate(e.target.value)}
                className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs"
              />
            </div>
            <div>
              <label htmlFor="bio-punch-serial" className="mb-1 block text-xs font-medium">
                Device (optional)
              </label>
              <select
                id="bio-punch-serial"
                value={punchSerial}
                onChange={(e) => setPunchSerial(e.target.value)}
                className="min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 text-xs"
              >
                <option value="">All branch devices</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.serialNumber}>
                    {d.deviceName}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full" size="sm" loading={ingestingPunches}>
                <DownloadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ingest Punches</span>
              </Button>
            </div>
          </form>

          {punches.length === 0 ? (
            <p className="text-xs text-[var(--color-text-secondary)]">
              No biometric punch events in this queue yet.
            </p>
          ) : (
            <div className="space-y-2">
              {punches.slice(0, 25).map((p) => {
                const reviewable = !["admitted", "resolved", "dismissed"].includes(p.ingestStatus);
                return (
                  <div
                    key={p.id}
                    className="space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[var(--color-text-primary)]">
                          {p.memberName ? `${p.memberName} (${p.memberCode})` : `Unmapped ID: ${p.externalUserId}`}
                        </span>
                        <span className="ml-2 font-mono text-[var(--color-text-secondary)]">
                          {p.deviceName ?? p.deviceSerial} · {p.punchTimeRaw} {p.verifyMode ? `(${p.verifyMode})` : ""}
                        </span>
                      </div>
                      <StatusBadge
                        tone={
                          p.ingestStatus === "admitted" || p.ingestStatus === "resolved"
                            ? "active"
                            : p.ingestStatus === "dismissed" || p.ingestStatus === "cooldown_duplicate"
                              ? "neutral"
                              : "warning"
                        }
                        label={p.ingestStatus}
                      />
                    </div>

                    {reviewable ? (
                      <div className="grid gap-2 border-t border-[var(--color-border)] pt-2 sm:grid-cols-3">
                        {!p.memberId ? (
                          <MemberCombobox
                            id={`assign-${p.id}`}
                            label="Assign to Forge member"
                            value={assignMemberByPunch[p.id] ?? ""}
                            onChange={(memberId) => setAssignMemberByPunch((prev) => ({ ...prev, [p.id]: memberId }))}
                          />
                        ) : null}
                        <div>
                          <label htmlFor={`reason-${p.id}`} className="mb-1 block text-[11px] font-medium">
                            Override reason (for clock-skew / inactive)
                          </label>
                          <input
                            id={`reason-${p.id}`}
                            value={overrideReasonByPunch[p.id] ?? ""}
                            onChange={(e) => setOverrideReasonByPunch((prev) => ({ ...prev, [p.id]: e.target.value }))}
                            placeholder="Optional override note…"
                            className="min-h-9 w-full rounded border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2 text-xs"
                          />
                        </div>
                        <div className="flex flex-wrap items-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            loading={resolvingPunchId === p.id}
                            disabled={!p.memberId && !assignMemberByPunch[p.id]}
                            onClick={() =>
                              void handleResolvePunch(
                                p,
                                overrideReasonByPunch[p.id]?.trim() ? "admit_override" : "assign_and_admit",
                              )
                            }
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Admit</span>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            loading={resolvingPunchId === p.id}
                            onClick={() => void handleResolvePunch(p, "dismiss")}
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Dismiss</span>
                          </Button>
                        </div>
                      </div>
                    ) : null}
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
