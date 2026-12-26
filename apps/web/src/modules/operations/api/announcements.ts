// Announcements API for the operations module: the only place its screens learn URLs and response shapes.
// Types come from the generated contract (packages/api-contract/openapi.json), never hand-written.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import type { ApiFetch } from "@/shared/auth/session-context";

export type Announcement = components["schemas"]["AnnouncementDto"];
export type AnnouncementCreated = components["schemas"]["AnnouncementCreatedDto"];
export type AnnouncementPage = components["schemas"]["AnnouncementPageDto"];

export const announcementAudiences = ["all_staff", "trainers", "members"] as const;
export type AnnouncementAudience = (typeof announcementAudiences)[number];

export interface NewAnnouncement {
  title: string;
  body: string;
  audience: AnnouncementAudience;
  publishAt: string;
  expiresAt: string | null;
}

/** One page of announcements, newest first. */
export async function listAnnouncements(
  apiFetch: ApiFetch,
  { cursor, limit }: { cursor?: string | null; limit: number },
): Promise<AnnouncementPage> {
  const { data } = await apiFetch<AnnouncementPage>(`/api/v1/announcements${toQueryString({ limit, cursor })}`);
  return data;
}

export async function createAnnouncement(apiFetch: ApiFetch, input: NewAnnouncement): Promise<AnnouncementCreated> {
  const { data } = await apiFetch<AnnouncementCreated>("/api/v1/announcements", { method: "POST", body: input });
  return data;
}
