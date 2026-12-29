"use client";

import { useCan } from "@/shared/auth/access";
import React, { useEffect, useState } from "react";
import { Clock, DownloadCloud, RefreshCw, ShieldCheck, Terminal } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { OwnerStepUpFields, ownerStepUp } from "@/shared/ui/owner-step-up-fields";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import {
  getBiometricState,
  listBiometricCommands,
  pullDeviceLogs,
  saveBiometricConnector,
  setDeviceRevoked,
  syncBiometricDevices,
  syncDeviceTime,
  type BiometricCommand as BiometricCommandView,
  type BiometricConnector as BiometricConnectorView,
  type BiometricDevice as BiometricDeviceView,
  type BiometricState,
} from "../api/biometrics";
import { BiometricMappingCard } from "./biometric-mapping-card";
import { connectorStatus } from "@/shared/lib/connector-status";
import { formatDateTime, formatStatus } from "@/shared/lib/format";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { dayInZone } from "@/shared/lib/zoned-time";
import { ConnectorStatusBadge } from "@/shared/ui/connector-status-badge";
import { RequiredMark } from "@/shared/ui/required-mark";
import { SkeletonLines } from "@/shared/ui/skeleton";

export function BiometricSettingsPanel() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const canConfigure = useCan()("devices.configure");

  const [connector, setConnector] = useState<BiometricConnectorView | null>(null);
  const [devices, setDevices] = useState<BiometricDeviceView[]>([]);
  const [commands, setCommands] = useState<BiometricCommandView[]>([]);
  const [commandsLoaded, setCommandsLoaded] = useState(false);
  const [executedFilter, setExecutedFilter] = useState<"false" | "true">("false");

  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [ownerCode, setOwnerCode] = useState("");
  const [allowLanHttp, setAllowLanHttp] = useState(false);
  const [enabled, setEnabled] = useState(true);

  const [loading, setLoading] = useState(!demo);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [busySerial, setBusySerial] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const timeZone = useBranchTimeZone();
  const testedOn = connector?.lastTestedAt ? dayInZone(new Date(connector.lastTestedAt), timeZone) : null;
  const status = connectorStatus(
    connector && {
      enabled: connector.enabled,
      lastError: connector.lastError,
      verifiedOn: testedOn,
      failedOn: testedOn,
    },
  );

  // Linked members are read by their own card, once the gateway is known to be enabled.
  const [revision, setRevision] = useState(0);
  const show = (data: BiometricState) => {
    setConnector(data.connector);
    setDevices(data.devices);
    if (data.connector) {
      setBaseUrl(data.connector.baseUrl);
      setAllowLanHttp(data.connector.allowLanHttp);
      setEnabled(data.connector.enabled);
    }
  };

  const loadState = async () => {
    try {
      show(await getBiometricState(apiFetch));
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load biometric connector.");
    }
  };

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void getBiometricState(apiFetch)
      .then((data) => {
        if (active) show(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load biometric connector.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  const handleSaveConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setSaving(true);
    try {
      const data = await saveBiometricConnector(
        apiFetch,
        { baseUrl: baseUrl.trim(), apiKey: apiKey.trim() || null, allowLanHttp, enabled },
        ownerStepUp(ownerPassword, ownerCode),
      );
      setConnector(data.connector);
      setDevices(data.devices);
      setApiKey("");
      setFeedback("Gateway settings saved. Press Sync Devices to test them.");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to save biometric connector.");
    } finally {
      setOwnerPassword("");
      setOwnerCode("");
      setSaving(false);
    }
  };

  const handleSyncDevices = async () => {
    setError(null);
    setFeedback(null);
    setSyncing(true);
    try {
      const data = await syncBiometricDevices(apiFetch);
      setDevices(data.devices);
      setFeedback(`Synced ${data.syncedCount} TimeWatch device(s): ${data.message}`);
      void loadState();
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
      const message = await syncDeviceTime(apiFetch, serial);
      setFeedback(`Time sync queued for ${serial}: ${message}`);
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
      const message = await pullDeviceLogs(apiFetch, serial);
      setFeedback(`Log pull command queued for ${serial}: ${message}`);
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
      setCommands(await listBiometricCommands(apiFetch, executed === "true"));
      setCommandsLoaded(true);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to inspect device command queue.");
    }
  };

  const handleToggleDeviceRevoke = async (dev: BiometricDeviceView) => {
    setError(null);
    setFeedback(null);
    setBusySerial(dev.serialNumber);
    try {
      await setDeviceRevoked(apiFetch, dev.serialNumber, !dev.revokedAt);
      setFeedback(
        dev.revokedAt
          ? `Reinstated terminal ${dev.serialNumber}. Re-sync members to restore access.`
          : `Revoked terminal ${dev.serialNumber}. Punches and enrollment sync are now blocked.`,
      );
      setRevision((n) => n + 1);
      void loadState();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update terminal credential state.");
    } finally {
      setBusySerial(null);
    }
  };

  if (demo) {
    return (
      <Card className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CardTitle>Biometric access gateway</CardTitle>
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
            <div>
              <CardTitle>Biometric access gateway (TimeWatch iDMS)</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Connects securely to your attendance terminals via HTTPS tunnel or local LAN bridge using encrypted
                gateway credentials.
              </p>
            </div>
          </div>
          {loading ? null : <ConnectorStatusBadge status={status} />}
        </div>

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

        {loading ? (
          <SkeletonLines label="the door gateway" className="min-h-28" />
        ) : (
          <form onSubmit={handleSaveConnector} className="space-y-3">
            <div className="grid gap-3 @xl:grid-cols-2">
              <div className="@xl:col-span-2">
                <label htmlFor="bio-base-url" className="mb-1 block text-xs font-medium">
                  TimeWatch iDMS Base URL
                  <RequiredMark />
                </label>
                <input
                  id="bio-base-url"
                  required
                  type="url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  disabled={!canConfigure}
                  placeholder="https://idms.yourgym.com or http://192.168.1.66:8001"
                  className="field w-full"
                />
              </div>

              <div className="@xl:col-span-2">
                <label htmlFor="bio-api-key" className="mb-1 block text-xs font-medium">
                  X-Api-Key Secret{" "}
                  {connector ? `(saved: ${connector.apiKeyMask} — leave blank to keep)` : <RequiredMark />}
                </label>
                <input
                  id="bio-api-key"
                  type="password"
                  autoComplete="new-password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  disabled={!canConfigure}
                  required={!connector}
                  placeholder={
                    connector
                      ? "Enter a new gateway key (min 12 chars)…"
                      : "Enter your TimeWatch X-Api-Key (min 12 chars)…"
                  }
                  className="field w-full"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs">
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-medium text-[var(--color-text-primary)]">
                <input
                  type="checkbox"
                  checked={allowLanHttp}
                  disabled={!canConfigure}
                  onChange={(e) => setAllowLanHttp(e.target.checked)}
                />
                <span>Allow plaintext HTTP for private LAN gateway (Node.js self-hosted bridge only)</span>
              </label>

              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-medium text-[var(--color-text-primary)]">
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={!canConfigure}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                <span>Connector enabled</span>
              </label>
            </div>

            {canConfigure ? (
              <OwnerStepUpFields
                idPrefix="bio"
                password={ownerPassword}
                totp={ownerCode}
                onPasswordChange={setOwnerPassword}
                onTotpChange={setOwnerCode}
                disabled={saving}
              />
            ) : null}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {canConfigure ? (
                <Button type="submit" loading={saving} disabled={!ownerPassword}>
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{connector ? "Update gateway settings" : "Save & encrypt gateway"}</span>
                </Button>
              ) : (
                <span className="text-xs text-[var(--color-text-secondary)]">
                  You can view these settings but not change them.
                </span>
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
                Connected biometric terminals with per-device clock synchronization, log pull, and credential revocation
                controls.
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
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-[var(--color-text-primary)]">{dev.deviceName}</p>
                      <StatusBadge
                        tone={dev.status.toLowerCase() === "online" ? "active" : "warning"}
                        label={formatStatus(dev.status)}
                      />
                    </div>
                    <p className="mt-1 font-mono text-xs text-[var(--color-text-secondary)]">
                      {dev.serialNumber} {dev.deviceIp ? `· ${dev.deviceIp}` : ""}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] tabular-nums">
                      Users: {dev.userCount} · Faces: {dev.faceCount} · Fingers: {dev.fingerCount}
                      {dev.lastLogAt ? ` · Last punch: ${formatDateTime(dev.lastLogAt)}` : ""}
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
                    {canConfigure ? (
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
        <BiometricMappingCard devices={devices} revision={revision} setError={setError} setFeedback={setFeedback} />
      ) : null}
    </div>
  );
}
