// Announcements API for the operations module: the only place its screens learn URLs and response shapes.
// Types come from the generated contract (packages/api-contract/openapi.json), never hand-written.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type Announcement = components["schemas"]["AnnouncementDto"];
export type AnnouncementCreated = components["schemas"]["AnnouncementCreatedDto"];
type AnnouncementPage = components["schemas"]["AnnouncementPageDto"];

export const announcementAudiences = ["all_staff", "trainers", "members"] as const;
export type AnnouncementAudience = (typeof announcementAudiences)[number];

export interface NewAnnouncement {
  title: string;
  body: string;
  audience: AnnouncementAudience;
  publishAt: string;
  expiresAt: string | null;
}

export async function listAnnouncements(apiFetch: ApiFetch): Promise<Announcement[]> {
  const { data } = await apiFetch<AnnouncementPage>("/api/v1/announcements");
  return data.items;
}

export async function createAnnouncement(apiFetch: ApiFetch, input: NewAnnouncement): Promise<AnnouncementCreated> {
  const { data } = await apiFetch<AnnouncementCreated>("/api/v1/announcements", { method: "POST", body: input });
  return data;
}
