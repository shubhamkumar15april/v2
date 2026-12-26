// Assets and maintenance API for the operations module. Types come from the generated contract; status fields are
// narrowed to the values the API accepts.
import type { components } from "@/generated/api-schema";
import { toQueryString } from "@/shared/api/query";
import { readAllPages } from "@/shared/api/read-all-pages";
import type { ApiFetch } from "@/shared/auth/session-context";

export type AssetStatus = "in_service" | "out_of_service" | "retired";
export type MaintenanceStatus = "open" | "in_progress" | "done";

export type Asset = Omit<components["schemas"]["AssetSummaryDto"], "status"> & { status: AssetStatus };
export type MaintenanceTask = Omit<components["schemas"]["MaintenanceTaskDto"], "status"> & {
  status: MaintenanceStatus;
};

export interface AssetPage {
  items: Asset[];
  nextCursor: string | null;
}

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

/** Every asset of the branch: the task form needs them all to choose from. */
export async function listAssets(apiFetch: ApiFetch, readPage = listAssetPage): Promise<Asset[]> {
  return readAllPages((cursor) => readPage(apiFetch, cursor));
}

export async function listAssetPage(apiFetch: ApiFetch, cursor: string | null = null): Promise<AssetPage> {
  const { data } = await apiFetch<AssetPage>(`/api/v1/assets${toQueryString({ limit: 200, cursor })}`);
  return data;
}

export interface MaintenanceTaskPage {
  items: MaintenanceTask[];
  nextCursor: string | null;
}

/** One page of maintenance tasks: unfinished ones first, then by due date. */
export async function listMaintenanceTasks(
  apiFetch: ApiFetch,
  { cursor, limit }: { cursor?: string | null; limit: number },
): Promise<MaintenanceTaskPage> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  const { data } = await apiFetch<MaintenanceTaskPage>(`/api/v1/maintenance?${params}`);
  return data;
}

/** Staff who can be assigned maintenance tasks (management only; an empty list when not permitted). */
export async function listStaffOptions(apiFetch: ApiFetch): Promise<{ items: StaffOption[] }> {
  const { data } = await apiFetch<{ items: StaffOption[] }>("/api/v1/users?limit=100");
  return data;
}

/** What the Assets page opens with (GET /maintenance including the rest, with this file's narrower status types). */
export interface AssetsWorkspace {
  maintenance: MaintenanceTaskPage;
  assets: AssetPage | null;
  staff: { items: StaffOption[] } | null;
}
export const assetsWorkspaceUrl = (query: { limit: number }) =>
  `/api/v1/maintenance${toQueryString({ ...query, include: "assets,staff" })}`;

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

export async function renameAsset(
  apiFetch: ApiFetch,
  asset: Asset,
  input: { name: string; location: string },
): Promise<void> {
  await apiFetch(`/api/v1/assets/${encodeURIComponent(asset.id)}`, {
    method: "PATCH",
    ifMatch: asset.version,
    body: input,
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
