// Assets and maintenance API for the operations module. Types come from the generated contract; status fields are
// narrowed to the values the API accepts.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type AssetStatus = "in_service" | "out_of_service" | "retired";
export type MaintenanceStatus = "open" | "in_progress" | "done";

export type Asset = Omit<components["schemas"]["AssetSummaryDto"], "status"> & { status: AssetStatus };
export type MaintenanceTask = Omit<components["schemas"]["MaintenanceTaskDto"], "status"> & {
  status: MaintenanceStatus;
};

export interface StaffOption {
  id: string;
  displayName: string;
  role: string;
}

export interface NewAsset {
  assetTag: string;
  name: string;
  serialNumber: string | null;
  location: string;
  purchaseDate: string | null;
  warrantyUntil: string | null;
}

export interface NewMaintenanceTask {
  assetId: string;
  description: string;
  dueOn: string;
  assigneeUserId: string | null;
}

export async function listAssets(apiFetch: ApiFetch): Promise<Asset[]> {
  const { data } = await apiFetch<{ items: Asset[] }>("/api/v1/assets");
  return data.items;
}

export async function listMaintenanceTasks(apiFetch: ApiFetch): Promise<MaintenanceTask[]> {
  const { data } = await apiFetch<{ items: MaintenanceTask[] }>("/api/v1/maintenance");
  return data.items;
}

/** Staff who can be assigned maintenance tasks (management only; an empty list when not permitted). */
export async function listStaffOptions(apiFetch: ApiFetch): Promise<StaffOption[]> {
  const { data } = await apiFetch<{ items: StaffOption[] }>("/api/v1/users?limit=100");
  return data.items;
}

export async function createAsset(apiFetch: ApiFetch, input: NewAsset): Promise<void> {
  await apiFetch("/api/v1/assets", { method: "POST", body: input });
}

export async function setAssetStatus(apiFetch: ApiFetch, asset: Asset, status: AssetStatus): Promise<void> {
  await apiFetch(`/api/v1/assets/${encodeURIComponent(asset.id)}`, {
    method: "PATCH",
    ifMatch: asset.version,
    body: { name: null, location: null, status },
  });
}

export async function createMaintenanceTask(apiFetch: ApiFetch, input: NewMaintenanceTask): Promise<void> {
  await apiFetch("/api/v1/maintenance", { method: "POST", body: input });
}

export async function setMaintenanceStatus(
  apiFetch: ApiFetch,
  task: MaintenanceTask,
  status: MaintenanceStatus,
): Promise<void> {
  await apiFetch(`/api/v1/maintenance/${encodeURIComponent(task.id)}`, {
    method: "PATCH",
    ifMatch: task.version,
    body: { status, assigneeUserId: null },
  });
}
