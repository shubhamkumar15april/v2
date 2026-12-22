// Media API (Bunny Stream, ADR 0006): library settings, videos, signed playback, and the browser-to-Bunny TUS upload.
// Served by the .NET Media module only; the legacy BFF answers these paths with 404.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type MediaLibrary = Schemas["MediaLibraryDto"];
export type MediaLibrarySaved = Schemas["MediaLibrarySavedDto"];
export type MediaVideo = Schemas["MediaVideoDto"];
export type MediaUploadCreated = Schemas["MediaUploadCreatedDto"];
export type MediaUploadTicket = Schemas["MediaUploadTicketDto"];
export type MediaPlayback = Schemas["MediaPlaybackDto"];
export type MediaKind = "exercise" | "class";
export type MediaVisibility = "staff" | "members";

export interface MediaLibraryInput {
  libraryId: string;
  cdnHostname?: string;
  apiKey?: string;
  tokenKey?: string;
  enabled: boolean;
  rotateWebhook?: boolean;
}

export interface MediaVideoInput {
  title: string;
  kind: MediaKind;
  visibility: MediaVisibility;
}

export async function getMediaLibrary(apiFetch: ApiFetch): Promise<MediaLibrary> {
  const { data } = await apiFetch<MediaLibrary>("/api/v1/media/library");
  return data;
}

/** Saves the library; keys are encrypted at rest. `webhookUrl` is returned only when a new token was issued. */
export async function saveMediaLibrary(apiFetch: ApiFetch, input: MediaLibraryInput): Promise<MediaLibrarySaved> {
  const { data } = await apiFetch<MediaLibrarySaved>("/api/v1/media/library", { method: "PUT", body: input });
  return data;
}

export async function listMediaVideos(apiFetch: ApiFetch, kind?: MediaKind): Promise<MediaVideo[]> {
  const { data } = await apiFetch<Schemas["MediaVideoListDto"]>(`/api/v1/media/videos${kind ? `?kind=${kind}` : ""}`);
  return data.items;
}

export async function createMediaVideo(apiFetch: ApiFetch, input: MediaVideoInput): Promise<MediaUploadCreated> {
  const { data } = await apiFetch<MediaUploadCreated>("/api/v1/media/videos", { method: "POST", body: input });
  return data;
}

export async function getMediaPlayback(apiFetch: ApiFetch, id: string): Promise<MediaPlayback> {
  const { data } = await apiFetch<MediaPlayback>(`/api/v1/media/videos/${encodeURIComponent(id)}/playback`, {
    fresh: true,
  });
  return data;
}

export async function refreshMediaVideo(apiFetch: ApiFetch, id: string): Promise<MediaVideo> {
  const { data } = await apiFetch<MediaVideo>(`/api/v1/media/videos/${encodeURIComponent(id)}/refresh`, {
    method: "POST",
  });
  return data;
}

export async function deleteMediaVideo(apiFetch: ApiFetch, id: string): Promise<void> {
  await apiFetch<unknown>(`/api/v1/media/videos/${encodeURIComponent(id)}`, { method: "DELETE" });
}

const CHUNK_BYTES = 8 * 1024 * 1024;

const base64 = (value: string) => btoa(String.fromCharCode(...new TextEncoder().encode(value)));

/**
 * Uploads a file straight to Bunny Stream with the TUS 1.0 protocol (create, then PATCH in 8 MiB chunks),
 * authorized by the short-lived signature from {@link createMediaVideo}. The file never passes through Forge.
 */
export async function uploadToBunny(
  ticket: MediaUploadTicket,
  file: File,
  title: string,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const auth = {
    "Tus-Resumable": "1.0.0",
    AuthorizationSignature: ticket.signature,
    AuthorizationExpire: String(ticket.expires),
    VideoId: ticket.videoId,
    LibraryId: ticket.libraryId,
  };
  const created = await fetch(ticket.endpoint, {
    method: "POST",
    headers: {
      ...auth,
      "Upload-Length": String(file.size),
      "Upload-Metadata": `filetype ${base64(file.type || "video/mp4")},title ${base64(title)}`,
    },
    signal,
  });
  const location = created.headers.get("Location");
  if (!created.ok || !location) throw new Error(`Upload could not start (HTTP ${created.status}).`);
  const uploadUrl = new URL(location, ticket.endpoint).toString();

  let offset = 0;
  while (offset < file.size) {
    const chunk = file.slice(offset, Math.min(offset + CHUNK_BYTES, file.size));
    const response = await fetch(uploadUrl, {
      method: "PATCH",
      headers: { ...auth, "Upload-Offset": String(offset), "Content-Type": "application/offset+octet-stream" },
      body: chunk,
      signal,
    });
    if (!response.ok)
      throw new Error(`Upload failed at ${Math.round((offset / file.size) * 100)}% (HTTP ${response.status}).`);
    const next = Number(response.headers.get("Upload-Offset"));
    offset = Number.isFinite(next) && next > offset ? next : offset + chunk.size;
    onProgress?.(offset / file.size);
  }
}

/** Bunny's signed player origin (the only frame-src the CSP allows). */
export const BUNNY_PLAYER_ORIGIN = "https://iframe.mediadelivery.net";

/** True when `url` is an https embed URL on Bunny's player origin; anything else is never framed. */
export function isBunnyPlayerUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === BUNNY_PLAYER_ORIGIN && parsed.pathname.startsWith("/embed/");
  } catch {
    return false;
  }
}
