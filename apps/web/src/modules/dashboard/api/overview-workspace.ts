// Overview API: the whole command-center screen in one request. Feeds the role may not read come back null; feeds
// that failed are named in `unavailable`.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

export type OverviewWorkspace = components["schemas"]["OverviewWorkspaceDto"];

export async function getOverviewWorkspace(apiFetch: ApiFetch): Promise<OverviewWorkspace> {
  const { data } = await apiFetch<OverviewWorkspace>("/api/v1/overview/workspace");
  return data;
}
