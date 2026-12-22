import { group, sleep } from "k6";
import { read, think } from "../lib/api.ts";

/** What monitors and signed-out browsers hit: the liveness probe and the anonymous session probe. */
export function anonymousJourney(): void {
  group("anonymous", () => {
    read("/health", "health");
    read("/session", "session");
  });
  sleep(think(0.5, 1.5));
}
