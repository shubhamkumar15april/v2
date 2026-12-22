// Readable text for a lead's activity timeline. The server stores short machine notes ("Stage: new (walk_in)",
// "new -> contacted", "Created new member mem_…"); this only changes how they are shown, not what is stored.
import { formatStatus } from "@/shared/lib/format";

const CREATED = /^Stage: ([a-z_]+) \(([a-z_]+)\)$/;
const STAGE_CHANGE = /^([a-z_]+) -> ([a-z_]+)$/;
const CONVERTED = /^(Created new member|Linked to existing member) mem_[A-Za-z0-9_-]+$/;

export function describeLeadActivity(type: string, note: string): string {
  if (type === "created") {
    const match = CREATED.exec(note);
    if (match) return `Stage ${formatStatus(match[1])}, source ${formatStatus(match[2])}`;
  }
  if (type === "stage_changed") {
    const match = STAGE_CHANGE.exec(note);
    if (match) return `${formatStatus(match[1])} → ${formatStatus(match[2])}`;
  }
  if (type === "converted") {
    const match = CONVERTED.exec(note);
    if (match) return match[1] === "Created new member" ? "Created a new member" : "Linked to an existing member";
  }
  return note;
}
