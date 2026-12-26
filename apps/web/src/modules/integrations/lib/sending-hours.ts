/** When the timer may send messages, in the branch's own time ("HH:MM"). Null means any time. */
export interface SendingHours {
  from: string;
  to: string;
}

/** Reads the messaging connection's `config`. */
export function sendingHours(config: Record<string, unknown> | undefined): SendingHours | null {
  const from = config?.sendFrom;
  const to = config?.sendTo;
  return typeof from === "string" && typeof to === "string" ? { from, to } : null;
}

/** "21:30" as "9:30 pm". */
function clock(time: string): string {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
}

export function describeSendingHours(hours: SendingHours | null): string {
  return hours ? `between ${clock(hours.from)} and ${clock(hours.to)}` : "at any time of day";
}
