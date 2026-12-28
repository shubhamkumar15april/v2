// Overview API: the whole command-center screen in one request, whose parts arrive one by one. Feeds the role may not
// read come back null; feeds that failed are named in `unavailable`.
import type { components } from "@/generated/api-schema";
import { HOME_READ } from "@/shared/api/branch-overview";
import type { PageRead } from "@/shared/api/use-screen-read";
import type { ApiFetch } from "@/shared/auth/session-context";

export type OverviewWorkspace = PageRead<"overview", components["schemas"]["OverviewDto"]> & {
  unavailable: string[];
};

type Answer = OverviewWorkspace["overview"];
/** What is in so far: a part that is still on its way is absent. */
export type OverviewSoFar = Pick<OverviewWorkspace, "overview" | "unavailable"> & Partial<OverviewWorkspace>;

const partsOf = ({ included, ...overview }: Answer): OverviewSoFar => ({ overview, unavailable: [], ...included });

export async function getOverviewWorkspace(
  apiFetch: ApiFetch,
  onPart?: (soFar: OverviewSoFar) => void,
): Promise<OverviewSoFar> {
  const { data } = await apiFetch<Answer>(HOME_READ, {
    onPart: onPart && ((soFar: Answer) => onPart(partsOf(soFar))),
  });
  return partsOf(data);
}
