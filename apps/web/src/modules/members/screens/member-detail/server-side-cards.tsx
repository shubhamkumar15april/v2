"use client";

// Server member view side cards that only staff with the right role see: messaging consent and biometric terminals.
import React, { useState } from "react";
import Link from "next/link";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import type { ApiFetch } from "@/shared/auth/session-context";
import { enrollBiometricMember, removeBiometricMapping, resyncBiometricMapping } from "@/modules/biometrics";
import { formatDate } from "@/shared/lib/format";

export interface MessagingConsent {
  smsOptIn: boolean;
  whatsappOptIn: boolean;
  emailOptIn: boolean;
}

/** Per-channel opt-in. Holds its own copy; the parent remounts it (key) when the saved consent changes. */
export function ConsentCard({
  initial,
  busy,
  editing,
  onSave,
}: {
  initial: MessagingConsent;
  busy: boolean;
  /** Edit mode: without it the choices are only shown. */
  editing: boolean;
  onSave: (consent: MessagingConsent) => void;
}) {
  const [consent, setConsent] = useState(initial);
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Notification consent (SMS / WhatsApp / email)</CardTitle>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Reminder jobs respect per-channel opt-in consent before dispatching.
          </p>
        </div>
        {editing ? (
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => onSave(consent)}>
            Save preferences
          </Button>
        ) : null}
      </div>
      <fieldset disabled={!editing} className="flex flex-wrap gap-5 text-xs">
        <legend className="sr-only">Channels this member agreed to</legend>
        <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={consent.smsOptIn}
            onChange={(e) => setConsent((c) => ({ ...c, smsOptIn: e.target.checked }))}
          />
          <span>SMS Opt-In</span>
        </label>
        <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={consent.whatsappOptIn}
            onChange={(e) => setConsent((c) => ({ ...c, whatsappOptIn: e.target.checked }))}
          />
          <span>WhatsApp Opt-In</span>
        </label>
        <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={consent.emailOptIn}
            onChange={(e) => setConsent((c) => ({ ...c, emailOptIn: e.target.checked }))}
          />
          <span>Email Opt-In</span>
        </label>
      </fieldset>
    </Card>
  );
}

export interface MemberBioMapping {
  id: string;
  deviceSerial: string;
  deviceName: string | null;
  externalUserId: string;
  syncStatus: string;
  accessTo: string | null;
  lastError: string | null;
}

export interface MemberBioDevice {
  id: string;
  serialNumber: string;
  deviceName: string;
  revokedAt: string | null;
}

export function BiometricCard({
  apiFetch,
  memberId,
  memberCode,
  mappings,
  devices,
  editing,
  run,
}: {
  apiFetch: ApiFetch;
  memberId: string;
  memberCode: string;
  mappings: MemberBioMapping[];
  devices: MemberBioDevice[];
  /** Edit mode: without it only the sync state is shown. */
  editing: boolean;
  run: (fn: () => Promise<string>) => Promise<void>;
}) {
  const [bioTargetSerial, setBioTargetSerial] = useState(devices[0]?.serialNumber ?? "");
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Biometric access terminals (TimeWatch iDMS)</CardTitle>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Manage hardware access sync for {memberCode}. Validity windows follow active membership dates.
          </p>
        </div>
        <Link
          href="/attendance/devices"
          className="text-xs font-medium text-[var(--color-accent-text)] hover:underline"
        >
          Biometric devices
        </Link>
      </div>

      {mappings.length > 0 ? (
        <ul className="space-y-2 text-xs">
          {mappings.map((mp) => (
            <li
              key={mp.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[var(--color-text-primary)]">
                    {mp.deviceName ?? mp.deviceSerial}
                  </span>
                  <StatusBadge
                    tone={mp.syncStatus === "synced" ? "active" : mp.syncStatus === "failed" ? "danger" : "warning"}
                    label={mp.syncStatus}
                  />
                </div>
                <p className="mt-0.5 text-[var(--color-text-secondary)]">
                  UserID: <span className="font-mono">{mp.externalUserId}</span>
                  {mp.accessTo ? ` · Valid thru ${formatDate(mp.accessTo)}` : " · Suspended"}
                  {mp.lastError ? ` · ${mp.lastError}` : ""}
                </p>
              </div>
              <div className={editing ? "flex flex-wrap gap-2" : "hidden"}>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void run(async () => {
                      await resyncBiometricMapping(apiFetch, mp.id);
                      return `Re-synced ${mp.deviceSerial}.`;
                    })
                  }
                >
                  Re-sync
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="dangerOutline"
                  onClick={() =>
                    void run(async () => {
                      await removeBiometricMapping(apiFetch, mp.id);
                      return `Removed from ${mp.deviceSerial}.`;
                    })
                  }
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-[var(--color-text-secondary)]">Not enrolled on any biometric terminal yet.</p>
      )}

      {editing && devices.length > 0 ? (
        <div className="flex flex-wrap items-end gap-2 pt-1">
          <div className="min-w-52 flex-1">
            <label htmlFor="mem-bio-serial" className="mb-1 block text-xs font-medium">
              Enroll on terminal
            </label>
            <select
              id="mem-bio-serial"
              value={bioTargetSerial}
              onChange={(e) => setBioTargetSerial(e.target.value)}
              className="field field-sm w-full"
            >
              {devices.map((d) => (
                <option key={d.id} value={d.serialNumber}>
                  {d.deviceName} ({d.serialNumber})
                </option>
              ))}
            </select>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() =>
              void run(async () => {
                await enrollBiometricMember(apiFetch, {
                  memberId: memberId,
                  serial: bioTargetSerial,
                  externalUserId: memberCode,
                });
                return `Synced biometric access to ${bioTargetSerial}.`;
              })
            }
          >
            Enroll / Sync
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
