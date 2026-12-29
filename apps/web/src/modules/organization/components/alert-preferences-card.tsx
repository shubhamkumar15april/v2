"use client";

import React, { useState } from "react";
import { BellRing } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { ALERT_KINDS, type AlertKind } from "@/shared/api/alerts";
import { useCustomization } from "@/shared/customization/preferences";
import { Toast } from "@/shared/ui/toast";

/**
 * Owner and Manager alert switches (bell and dashboard). Personal: saved with the user's workspace preferences, so
 * each owner or manager chooses their own. Nothing is sent to members from here.
 */
export function AlertPreferencesCard() {
  const { prefs, updatePrefs } = useCustomization();
  const [draft, setDraft] = useState<Record<AlertKind, boolean>>(prefs.alerts);
  const [loaded, setLoaded] = useState(prefs.alerts);
  if (loaded !== prefs.alerts) {
    // Preferences arrived from the server (or were saved): show them.
    setLoaded(prefs.alerts);
    setDraft(prefs.alerts);
  }
  const [saved, setSaved] = useState<string | null>(null);
  const dirty = ALERT_KINDS.some(({ id }) => draft[id] !== prefs.alerts[id]);

  return (
    <Card id="alerts" className="scroll-mt-24 space-y-4">
      <div className="flex items-center gap-2">
        <BellRing className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
        <div>
          <CardTitle>Your alerts</CardTitle>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Choose which alerts appear in the notification bell and on the dashboard. Owners and managers only.
          </p>
        </div>
      </div>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          updatePrefs((prev) => ({ ...prev, alerts: { ...draft } }));
          setSaved("Alert settings saved.");
        }}
      >
        <fieldset className="grid gap-2 @xl:grid-cols-2">
          <legend className="sr-only">Alerts to show</legend>
          {ALERT_KINDS.map((kind) => (
            <label
              key={kind.id}
              className="flex min-h-11 items-start gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-sm"
            >
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={draft[kind.id]}
                onChange={(e) => {
                  setSaved(null);
                  setDraft((prev) => ({ ...prev, [kind.id]: e.target.checked }));
                }}
              />
              <span>
                <span className="block font-medium text-[var(--color-text-primary)]">{kind.label}</span>
                <span className="block text-xs text-[var(--color-text-secondary)]">{kind.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Toast onClose={() => setSaved(null)}>{saved}</Toast>
          <Button type="submit" disabled={!dirty}>
            Save alert settings
          </Button>
        </div>
      </form>
    </Card>
  );
}
