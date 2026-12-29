"use client";

import React, { useEffect, useState } from "react";
import { RefreshCw, Trash2, UserPlus } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { LoadMore, ReadSection } from "@/shared/ui/read-section";
import { RequiredMark } from "@/shared/ui/required-mark";
import { StatusBadge } from "@/shared/ui/status-badge";
import { useApiPages } from "@/shared/api/use-api-read";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { MemberCombobox } from "@/modules/members";
import {
  enrollBiometricMember,
  listBiometricMappings,
  lookupDeviceUsers,
  reconcileBiometricMappings,
  removeBiometricMapping,
  resyncBiometricMapping,
  type BiometricDevice,
  type BiometricDeviceUser,
  type BiometricMappingStatus,
} from "../api/biometrics";
import { formatDate } from "@/shared/lib/format";
import { EmptyState, NoMatches } from "@/shared/ui/empty-state";
import { FilterBar, SearchField, FilterSelect } from "@/shared/ui/filter-bar";

const pageSize = 25;

/** Members linked to terminals: enroll, re-sync, remove. Mounted (and read) only while the gateway is enabled. */
export function BiometricMappingCard({
  devices,
  revision,
  setError,
  setFeedback,
}: {
  devices: BiometricDevice[];
  /** Changes when a write outside this card (such as revoking a device) may have changed the links. */
  revision: number;
  setError: (message: string | null) => void;
  setFeedback: (message: string | null) => void;
}) {
  const { apiFetch } = useSession();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<BiometricMappingStatus | "">("");
  const mappings = useApiPages(
    `biometrics/mappings/${revision}/${status}/${query}`,
    (api, cursor) => listBiometricMappings(api, { status: status || undefined, q: query, cursor, limit: pageSize }),
    "Could not load the linked members.",
    { keepPrevious: true },
  );
  const filtered = status !== "" || query !== "";
  const countLabel = mappings.data
    ? `${mappings.items.length}${mappings.hasMore ? "+" : ""} ${filtered ? "matching" : "linked"}`
    : "Linked members";

  const activeDevices = devices.filter((d) => !d.revokedAt);
  const [enrollMemberId, setEnrollMemberId] = useState("");
  const [chosenSerial, setEnrollSerial] = useState("");
  const enrollSerial = activeDevices.some((d) => d.serialNumber === chosenSerial)
    ? chosenSerial
    : (activeDevices[0]?.serialNumber ?? "");
  const [enrollExternalId, setEnrollExternalId] = useState("");
  const [enrollCard, setEnrollCard] = useState("");
  const [enrolling, setEnrolling] = useState(false);
  const [busyMappingId, setBusyMappingId] = useState<string | null>(null);
  const [reconcilingAll, setReconcilingAll] = useState(false);
  const [deviceUsers, setDeviceUsers] = useState<BiometricDeviceUser[]>([]);
  const [deviceUsersLoaded, setDeviceUsersLoaded] = useState(false);
  const [lookupSerial, setLookupSerial] = useState("");
  const [lookupUserId, setLookupUserId] = useState("");
  const [lookingUpUsers, setLookingUpUsers] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const handleEnrollMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollMemberId || !enrollSerial) return;
    setError(null);
    setFeedback(null);
    setEnrolling(true);
    try {
      const data = await enrollBiometricMember(apiFetch, {
        memberId: enrollMemberId,
        serial: enrollSerial,
        ...(enrollExternalId.trim() ? { externalUserId: enrollExternalId.trim() } : {}),
        ...(enrollCard.trim() ? { cardNumber: enrollCard.trim() } : {}),
      });
      void mappings.reload();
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
      void mappings.reload();
    } finally {
      setEnrolling(false);
    }
  };

  const handleResyncMapping = async (mappingId: string) => {
    setError(null);
    setFeedback(null);
    setBusyMappingId(mappingId);
    try {
      const mapping = await resyncBiometricMapping(apiFetch, mappingId);
      void mappings.reload();
      setFeedback(`Re-synced ${mapping.memberName} on ${mapping.deviceSerial} (${mapping.syncStatus}).`);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to re-sync member access.");
      void mappings.reload();
    } finally {
      setBusyMappingId(null);
    }
  };

  const handleRemoveMapping = async (mappingId: string, force = false) => {
    setError(null);
    setFeedback(null);
    setBusyMappingId(mappingId);
    try {
      await removeBiometricMapping(apiFetch, mappingId, force);
      void mappings.reload();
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
      const items = await lookupDeviceUsers(apiFetch, {
        ...(lookupSerial.trim() ? { serial: lookupSerial.trim() } : {}),
        ...(lookupUserId.trim() ? { externalUserId: lookupUserId.trim() } : {}),
      });
      setDeviceUsers(items);
      setDeviceUsersLoaded(true);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to query device user directory.");
    } finally {
      setLookingUpUsers(false);
    }
  };

  const handleReconcileAll = async () => {
    setError(null);
    setFeedback(null);
    setReconcilingAll(true);
    try {
      const data = await reconcileBiometricMappings(apiFetch);
      setFeedback(
        `Reconciled ${data.total} member-device mapping(s): ${data.synced} converged, ${data.failed} failed.`,
      );
      void mappings.reload();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Reconciliation sweep failed.");
    } finally {
      setReconcilingAll(false);
    }
  };

  const clearFilters = () => {
    setSearch("");
    setStatus("");
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div>
            <CardTitle>Member access sync</CardTitle>
            <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
              Link members to hardware terminals. Active membership dates automatically grant terminal access; freeze,
              expiry, cancel, or anonymization automatically revoke access.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="neutral" label={countLabel} />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={reconcilingAll}
            onClick={() => void handleReconcileAll()}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reconcile All Access</span>
          </Button>
        </div>
      </div>

      <form
        onSubmit={handleEnrollMapping}
        className="grid gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/60 p-4 @xl:grid-cols-2"
      >
        <MemberCombobox
          id="bio-enroll-member"
          label="Member to enroll"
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
            Target device
            <RequiredMark />
          </label>
          <select
            id="bio-enroll-serial"
            value={enrollSerial}
            required
            onChange={(e) => setEnrollSerial(e.target.value)}
            className="field w-full"
          >
            {activeDevices.length === 0 ? (
              <option value="">No active (non-revoked) devices available</option>
            ) : (
              activeDevices.map((d) => (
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
            placeholder="e.g. M-000001 or 9004"
            className="field w-full"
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
            className="field w-full"
          />
        </div>
        <div className="@xl:col-span-2">
          <Button
            type="submit"
            loading={enrolling}
            disabled={!enrollMemberId || !enrollSerial || activeDevices.length === 0}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>Enroll &amp; Sync Access Window</span>
          </Button>
        </div>
      </form>

      <FilterBar active={filtered} onClear={clearFilters} className="border-t border-[var(--color-border)] pt-4">
        <SearchField
          label="Search linked members"
          value={search}
          onChange={setSearch}
          placeholder="Search name, code or device ID"
        />
        <FilterSelect
          label="Status"
          name="Filter by sync status"
          value={status}
          onChange={(value) => setStatus(value as BiometricMappingStatus | "")}
        >
          <option value="">All statuses</option>
          <option value="failed">Failed</option>
          <option value="pending">Pending</option>
          <option value="synced">Synced</option>
          <option value="suspended">Suspended</option>
          <option value="revoked">Revoked</option>
        </FilterSelect>
      </FilterBar>
      <ReadSection read={mappings} label="linked members" rows={4}>
        {({ items }) =>
          items.length === 0 ? (
            filtered ? (
              <NoMatches what="linked members" active onClear={clearFilters} />
            ) : (
              <EmptyState
                icon={UserPlus}
                title="No members linked yet"
                description="Enroll a member above to push their access dates to a terminal."
              />
            )
          ) : (
            <div className="space-y-2">
              {items.map((mp) => (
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
                      {mp.accessTo ? ` · Valid thru ${formatDate(mp.accessTo)}` : " · Suspended"}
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
                      variant="dangerOutline"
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
          )
        }
      </ReadSection>
      <LoadMore read={mappings} label="Load more linked members" />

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
              className="field field-sm w-full"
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
              className="field field-sm w-full"
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            loading={lookingUpUsers}
            disabled={!lookupSerial && !lookupUserId}
          >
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
                    {u.hasFaceTemplate
                      ? `Face template on file (${u.faceTemplateBytes}B redacted)`
                      : "No face template"}
                  </span>
                </li>
              ))}
            </ul>
          )
        ) : null}
      </form>
    </Card>
  );
}
