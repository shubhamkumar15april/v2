"use client";

import React, { useEffect, useState } from "react";
import { Film } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { getMediaLibrary, saveMediaLibrary, type MediaLibrary } from "../api/media";
import { isMediaUnavailable, MEDIA_UNAVAILABLE_TEXT, problemText } from "../lib/media-unavailable";

const inputClass =
  "min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-xs";

/** Owner settings for the branch's Bunny Stream library: keys are write-only and the webhook URL is shown once. */
export function MediaLibraryPanel() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const isOwner = user?.role === "owner";
  const [library, setLibrary] = useState<MediaLibrary | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  // Until the first read settles, show neither the form nor a status: on the legacy server it answers 404.
  const [loading, setLoading] = useState(!demo);
  const [libraryId, setLibraryId] = useState("");
  const [cdnHostname, setCdnHostname] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [tokenKey, setTokenKey] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (demo || !authenticated || !isOwner) return;
    let active = true;
    getMediaLibrary(apiFetch).then(
      (item) => {
        if (!active) return;
        setLibrary(item);
        setLibraryId(item.libraryId ?? "");
        setCdnHostname(item.cdnHostname ?? "");
        setEnabled(item.enabled);
        setLoading(false);
      },
      (error: unknown) => {
        if (!active) return;
        if (isMediaUnavailable(error)) setUnavailable(true);
        else setMessage(problemText(error, "Could not load the video library settings."));
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, isOwner]);

  async function save(rotateWebhook = false) {
    setSaving(true);
    setMessage(null);
    try {
      const saved = await saveMediaLibrary(apiFetch, {
        libraryId: libraryId.trim(),
        cdnHostname: cdnHostname.trim() || undefined,
        apiKey: apiKey || undefined,
        tokenKey: tokenKey || undefined,
        enabled,
        rotateWebhook,
      });
      setLibrary(saved.library);
      setApiKey("");
      setTokenKey("");
      if (saved.webhookUrl) setWebhookUrl(saved.webhookUrl);
      setMessage("Video library saved.");
    } catch (error) {
      setMessage(problemText(error, "Could not save the video library."));
    } finally {
      setSaving(false);
    }
  }

  if (!isOwner) return null;

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <Film className="h-4 w-4" aria-hidden /> Video library (Bunny Stream)
        </CardTitle>
        {loading ? null : (
          <StatusBadge
            tone={library?.enabled ? "active" : "neutral"}
            label={
              unavailable
                ? "Not available"
                : library?.enabled
                  ? "Enabled"
                  : library?.configured
                    ? "Disabled"
                    : "Not configured"
            }
          />
        )}
      </div>
      {demo ? (
        <p className="text-xs text-[var(--color-text-secondary)]">
          Demo mode: exercise videos and on-demand classes use placeholders and nothing is uploaded.
        </p>
      ) : loading ? (
        <p className="text-xs text-[var(--color-text-secondary)]">Loading video library settings…</p>
      ) : unavailable ? (
        <p className="text-xs text-[var(--color-text-secondary)]">{MEDIA_UNAVAILABLE_TEXT}</p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="media-library-id" className="mb-1 block text-xs font-medium">
                Library ID
              </label>
              <input
                id="media-library-id"
                inputMode="numeric"
                value={libraryId}
                onChange={(e) => setLibraryId(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="media-cdn" className="mb-1 block text-xs font-medium">
                CDN hostname (for thumbnails)
              </label>
              <input
                id="media-cdn"
                value={cdnHostname}
                onChange={(e) => setCdnHostname(e.target.value)}
                placeholder="vz-xxxx.b-cdn.net"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="media-api-key" className="mb-1 block text-xs font-medium">
                Library API key {library?.apiKeyMask ? `(${library.apiKeyMask})` : ""}
              </label>
              <input
                id="media-api-key"
                type="password"
                autoComplete="off"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={library?.apiKeyMask ? "Enter a new key to rotate…" : "Bunny library API key"}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="media-token-key" className="mb-1 block text-xs font-medium">
                Embed token key {library?.tokenKeyMask ? `(${library.tokenKeyMask})` : ""}
              </label>
              <input
                id="media-token-key"
                type="password"
                autoComplete="off"
                value={tokenKey}
                onChange={(e) => setTokenKey(e.target.value)}
                placeholder={library?.tokenKeyMask ? "Enter a new key to rotate…" : "Token authentication key"}
                className={inputClass}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              Enabled
            </label>
            <div className="flex gap-2">
              {library?.configured ? (
                <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => void save(true)}>
                  Rotate webhook URL
                </Button>
              ) : null}
              <Button type="submit" size="sm" disabled={saving || !libraryId.trim()}>
                Save
              </Button>
            </div>
          </div>
          {webhookUrl ? (
            <div className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs">
              <p className="mb-1 font-medium">Webhook URL (shown once; paste it into Bunny → Stream → Webhook):</p>
              <code className="break-all">{webhookUrl}</code>
            </div>
          ) : null}
          {message ? (
            <p role="status" className="text-xs text-[var(--color-text-secondary)]">
              {message}
            </p>
          ) : null}
        </form>
      )}
    </Card>
  );
}
