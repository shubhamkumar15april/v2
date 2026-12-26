// Overview API: the whole command-center screen in one request. Feeds the role may not read come back null; feeds
// that failed are named in `unavailable`.
import type { components } from "@/generated/api-schema";
import { HOME_READ } from "@/shared/api/branch-overview";
import type { PageRead } from "@/shared/api/use-screen-read";
import type { ApiFetch } from "@/shared/auth/session-context";

export type OverviewWorkspace = PageRead<"overview", components["schemas"]["OverviewDto"]> & {
  unavailable: string[];
};

export async function getOverviewWorkspace(apiFetch: ApiFetch): Promise<OverviewWorkspace> {
  const { data } = await apiFetch<OverviewWorkspace["overview"]>(HOME_READ);
  const { included, ...overview } = data;
  return { overview, unavailable: [], ...included };
}
