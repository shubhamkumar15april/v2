"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Play, RefreshCw, Trash2, Upload } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge, type ForgeStatusTone } from "@/shared/ui/status-badge";
import { useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import {
  createMediaVideo,
  deleteMediaVideo,
  getMediaPlayback,
  isBunnyPlayerUrl,
  listMediaVideos,
  refreshMediaVideo,
  uploadToBunny,
  type MediaKind,
  type MediaVideo,
  type MediaVisibility,
} from "../api/media";
import {
  isMediaKnownUnavailable,
  isMediaUnavailable,
  MEDIA_UNAVAILABLE_TEXT,
  problemText,
} from "../lib/media-unavailable";
import { formatStatus } from "@/shared/lib/format";

const AUTHORS = new Set(["owner", "manager", "trainer"]);
const MANAGERS = new Set(["owner", "manager"]);

const STATUS_TONE: Record<string, ForgeStatusTone> = {
  ready: "active",
  processing: "scheduled",
  created: "neutral",
  failed: "danger",
};

const DEMO_VIDEOS: MediaVideo[] = [
  ["demo-squat", "Goblet squat form", "exercise", 95],
  ["demo-hinge", "Hip hinge drill", "exercise", 120],
  ["demo-hiit", "20-minute HIIT class", "class", 1200],
  ["demo-yoga", "Recovery yoga flow", "class", 1800],
].map(([id, title, kind, seconds]) => ({
  id: String(id),
  title: String(title),
  kind: String(kind),
  visibility: "members",
  status: "ready",
  durationSeconds: Number(seconds),
  thumbnailUrl: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}));

const duration = (seconds: number | null) =>
  seconds == null ? "" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * Exercise videos or on-demand classes: staff upload straight to Bunny Stream, everyone allowed plays a signed,
 * expiring embed. Demo mode shows placeholders and makes no network calls.
 */
export function VideoLibrary({
  kind,
  title,
  emptyText,
  settings,
}: {
  kind: MediaKind;
  title: string;
  emptyText?: string;
  /** Shown below once the server has answered with videos: on a server without them there is nothing to set up. */
  settings?: React.ReactNode;
}) {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const role = user?.role ?? "";
  const canUpload = AUTHORS.has(role);
  const canDelete = MANAGERS.has(role);

  const [loaded, setVideos] = useState<MediaVideo[]>([]);
  const demoVideos = useMemo(() => DEMO_VIDEOS.filter((video) => video.kind === kind), [kind]);
  const videos = demo ? demoVideos : loaded;
  const [unavailable, setUnavailable] = useState(!demo && isMediaKnownUnavailable());
  const [supported, setSupported] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [player, setPlayer] = useState<{ id: string; url: string | null } | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [visibility, setVisibility] = useState<MediaVisibility>(kind === "class" ? "members" : "staff");
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  const showLoadError = useCallback((error: unknown) => {
    if (isMediaUnavailable(error)) setUnavailable(true);
    else {
      // Videos exist on this server but could not be listed: the settings may be what needs fixing.
      setSupported(true);
      setMessage(problemText(error, "Could not load videos."));
    }
  }, []);

  const reload = useCallback(
    () => listMediaVideos(apiFetch, kind).then(setVideos, showLoadError),
    [apiFetch, kind, showLoadError],
  );

  useEffect(() => {
    if (demo || !authenticated || isMediaKnownUnavailable()) return;
    let active = true;
    listMediaVideos(apiFetch, kind).then(
      (items) => {
        if (!active) return;
        setVideos(items);
        setSupported(true);
      },
      (error: unknown) => {
        if (active) showLoadError(error);
      },
    );
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, kind, showLoadError]);

  async function play(video: MediaVideo) {
    if (demo) {
      setPlayer({ id: video.id, url: null });
      return;
    }
    setMessage(null);
    try {
      const playback = await getMediaPlayback(apiFetch, video.id);
      if (!isBunnyPlayerUrl(playback.embedUrl)) {
        setMessage("This video cannot be played right now.");
        return;
      }
      setPlayer({ id: video.id, url: playback.embedUrl });
    } catch (error) {
      setMessage(problemText(error, "This video cannot be played right now."));
    }
  }

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    if (!file || !uploadTitle.trim()) return;
    if (demo) {
      setMessage("Demo mode: uploads are disabled.");
      return;
    }
    setMessage(null);
    setProgress(0);
    try {
      const created = await createMediaVideo(apiFetch, { title: uploadTitle.trim(), kind, visibility });
      await uploadToBunny(created.upload, file, uploadTitle.trim(), setProgress);
      setUploadTitle("");
      setFile(null);
      setMessage("Uploaded. Bunny is processing the video; it becomes playable when ready.");
      await reload();
    } catch (error) {
      setMessage(problemText(error, "Upload failed."));
    } finally {
      setProgress(null);
    }
  }

  async function refresh(video: MediaVideo) {
    try {
      const updated = await refreshMediaVideo(apiFetch, video.id);
      setVideos((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    } catch (error) {
      setMessage(problemText(error, "Could not refresh the video status."));
    }
  }

  async function remove(video: MediaVideo) {
    if (!window.confirm(`Delete "${video.title}" from the video library? This cannot be undone.`)) return;
    try {
      await deleteMediaVideo(apiFetch, video.id);
      setVideos((items) => items.filter((item) => item.id !== video.id));
      if (player?.id === video.id) setPlayer(null);
    } catch (error) {
      setMessage(problemText(error, "Could not delete the video."));
    }
  }

  if (unavailable) {
    return (
      <Card className="space-y-2">
        <CardTitle>{title}</CardTitle>
        <p className="text-xs text-[var(--color-text-secondary)]">{MEDIA_UNAVAILABLE_TEXT}</p>
      </Card>
    );
  }

  const library = (
    <Card className="space-y-4">
      <CardTitle>{title}</CardTitle>

      {player ? (
        <div className="overflow-hidden rounded-xl border border-[var(--color-border)]">
          {player.url ? (
            <iframe
              title="Video player"
              src={player.url}
              className="aspect-video w-full"
              loading="lazy"
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              sandbox="allow-scripts allow-same-origin allow-presentation"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : (
            <div className="flex aspect-video w-full items-center justify-center bg-[var(--color-bg-subtle)] text-sm text-[var(--color-text-secondary)]">
              Demo video placeholder
            </div>
          )}
        </div>
      ) : null}

      {videos.length === 0 ? (
        <p className="text-xs text-[var(--color-text-secondary)]">{emptyText ?? "No videos yet."}</p>
      ) : (
        <ul className="divide-y divide-[var(--color-border)]">
          {videos.map((video) => (
            <li key={video.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{video.title}</p>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {duration(video.durationSeconds)}
                  {canUpload ? ` · ${video.visibility === "members" ? "Members" : "Staff only"}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge tone={STATUS_TONE[video.status] ?? "neutral"} label={formatStatus(video.status)} />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={video.status !== "ready"}
                  onClick={() => void play(video)}
                >
                  <Play className="h-3 w-3" aria-hidden /> Play
                </Button>
                {canUpload && !demo && video.status !== "ready" ? (
                  <Button size="sm" variant="ghost" aria-label="Refresh status" onClick={() => void refresh(video)}>
                    <RefreshCw className="h-3 w-3" aria-hidden />
                  </Button>
                ) : null}
                {canDelete && !demo ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete ${video.title}`}
                    onClick={() => void remove(video)}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden />
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canUpload ? (
        <form className="grid gap-2 @xl:grid-cols-[1fr_auto_auto_auto]" onSubmit={(event) => void upload(event)}>
          <input
            aria-label="Video title"
            value={uploadTitle}
            maxLength={160}
            onChange={(e) => setUploadTitle(e.target.value)}
            placeholder={kind === "class" ? "Class title" : "Exercise title"}
            className="field field-sm"
          />
          <select
            aria-label="Who can watch"
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as MediaVisibility)}
            className="field field-sm"
          >
            <option value="staff">Staff only</option>
            <option value="members">Members</option>
          </select>
          <input
            aria-label="Video file"
            type="file"
            accept="video/*"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="text-xs"
          />
          <Button type="submit" size="sm" disabled={!file || !uploadTitle.trim() || progress !== null}>
            <Upload className="h-3 w-3" aria-hidden />
            {progress !== null ? `${Math.round(progress * 100)}%` : "Upload"}
          </Button>
        </form>
      ) : null}

      {message ? (
        <p role="status" className="text-xs text-[var(--color-text-secondary)]">
          {message}
        </p>
      ) : null}
    </Card>
  );
  return (
    <>
      {library}
      {supported ? settings : null}
    </>
  );
}
