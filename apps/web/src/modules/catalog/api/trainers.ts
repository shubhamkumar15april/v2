// Trainers API for the catalog module. Types come from the generated contract.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import { readAllPages } from "@/shared/api/read-all-pages";
import type { PageRead } from "@/shared/api/use-screen-read";
import type { ApiFetch } from "@/shared/auth/session-context";

export type Trainer = components["schemas"]["TrainerDto"];
export type TrainerDetail = components["schemas"]["TrainerDetailDto"];

export interface NewTrainer {
  name: string;
  specialty: string;
  phone: string | null;
  email: string | null;
}

export type TrainerPage = components["schemas"]["TrainerPageDto"];

export async function listTrainerPage(apiFetch: ApiFetch, cursor: string | null = null): Promise<TrainerPage> {
  const { data } = await apiFetch<TrainerPage>(`/api/v1/trainers${toQueryString({ cursor })}`);
  return data;
}

/**
 * All the branch's trainers, by name: the enroll form and the class form choose from them. `readPage` lets a screen
 * take the first page from its opening request.
 */
export async function listTrainers(apiFetch: ApiFetch, readPage = listTrainerPage): Promise<Trainer[]> {
  return readAllPages((cursor) => readPage(apiFetch, cursor));
}

/** The trainer with their availability windows. */
export async function getTrainer(apiFetch: ApiFetch, id: string): Promise<TrainerDetail> {
  const { data } = await apiFetch<TrainerDetail>(`/api/v1/trainers/${encodeURIComponent(id)}`);
  return data;
}

/** What the trainer page opens with: the profile, the trainer's members and their classes. */
export type TrainerWorkspace = PageRead<"trainer", TrainerDetail>;
export const trainerWorkspaceUrl = (id: string) => `/api/v1/trainers/${encodeURIComponent(id)}?include=members,classes`;

/** PATCH /trainers/{id}; an empty specialty, phone or email clears it. */
export async function updateTrainer(
  apiFetch: ApiFetch,
  trainer: Trainer | TrainerDetail,
  changes: Record<"name" | "specialty" | "phone" | "email", string>,
): Promise<void> {
  await apiFetch(`/api/v1/trainers/${encodeURIComponent(trainer.id)}`, {
    method: "PATCH",
    ifMatch: trainer.version,
    body: changes,
  });
}

export async function createTrainer(apiFetch: ApiFetch, input: NewTrainer): Promise<void> {
  await apiFetch("/api/v1/trainers", { method: "POST", body: input });
}
