// Trainers API for the catalog module. Types come from the generated contract.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type Trainer = components["schemas"]["TrainerDto"];
export type TrainerDetail = components["schemas"]["TrainerDetailDto"];
export type TrainerAvailability = components["schemas"]["TrainerAvailabilityDto"];

export interface NewTrainer {
  name: string;
  specialty: string;
  phone: string | null;
  email: string | null;
}

/** The branch's trainers, by name. */
export async function listTrainers(apiFetch: ApiFetch): Promise<Trainer[]> {
  const { data } = await apiFetch<components["schemas"]["TrainerPageDto"]>("/api/v1/trainers");
  return data.items;
}

export async function getTrainer(apiFetch: ApiFetch, id: string): Promise<TrainerDetail> {
  const { data } = await apiFetch<TrainerDetail>(`/api/v1/trainers/${encodeURIComponent(id)}`);
  return data;
}

export async function listTrainerAvailability(apiFetch: ApiFetch, id: string): Promise<TrainerAvailability[]> {
  const { data } = await apiFetch<components["schemas"]["TrainerAvailabilityListDto"]>(
    `/api/v1/trainers/${encodeURIComponent(id)}/availability`,
  );
  return data.items;
}

export async function createTrainer(apiFetch: ApiFetch, input: NewTrainer): Promise<void> {
  await apiFetch("/api/v1/trainers", { method: "POST", body: input });
}
