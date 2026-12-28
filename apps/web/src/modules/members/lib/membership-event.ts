// What a membership event says beside its type, from the facts stored with it.
import { formatDate, formatStatus } from "@/shared/lib/format";

const words = (key: string) => formatStatus(key.replace(/([a-z])([A-Z])/g, "$1 $2"));

/** "Reason: Injury · Planned resume date: 4 Jan 2027". Internal ids are left out; "" when nothing else was stored. */
export function membershipEventDetail(payloadJson: string): string {
  let facts: unknown;
  try {
    facts = JSON.parse(payloadJson);
  } catch {
    return payloadJson;
  }
  if (typeof facts !== "object" || facts === null) return "";
  return Object.entries(facts)
    .filter(([key, value]) => value !== null && value !== "" && typeof value !== "object" && !/(^id|Id|_id)$/.test(key))
    .map(([key, value]) => {
      const text = String(value);
      return `${words(key)}: ${/^\d{4}-\d{2}-\d{2}$/.test(text) ? formatDate(text) : typeof value === "boolean" ? (value ? "yes" : "no") : text}`;
    })
    .join(" · ");
}
