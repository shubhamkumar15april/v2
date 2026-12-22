import { group, sleep } from "k6";
import { SEARCH_TERMS } from "../config.ts";
import { pick, read, think } from "../lib/api.ts";
import type { PerfSession } from "../lib/session.ts";

const management = new Set(["owner", "manager"]);

/**
 * A front-desk shift compressed into one iteration: the overview, member search (the A10.2 hot path), then the list
 * screens staff move between. Read-only, so it is safe against any environment, staging included.
 */
export function deskJourney(session: PerfSession): void {
  group("overview", () => {
    read("/session", "session");
    read("/overview", "overview");
  });
  sleep(think());

  group("member search", () => {
    for (let keystroke = 0; keystroke < 2; keystroke++) {
      read(`/members?q=${encodeURIComponent(pick(SEARCH_TERMS))}&limit=25`, "memberSearch");
      sleep(think(0.3, 1));
    }
    read("/members?limit=25", "members");
  });
  sleep(think());

  group("schedule and sales", () => {
    read("/classes?limit=25", "classes");
    sleep(think());
    read("/leads?limit=25", "leads");
    sleep(think());
    read("/renewals?window=14&limit=25", "renewals");
  });
  sleep(think());

  group("catalog and attendance", () => {
    read("/plans", "plans");
    read("/attendance?limit=25", "attendance");
  });

  if (management.has(session.role)) {
    sleep(think());
    group("insights", () => {
      read("/insights/summary?period=30d", "insights");
    });
  }
  sleep(think(2, 5));
}
