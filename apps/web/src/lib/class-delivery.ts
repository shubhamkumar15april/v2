import type { ForgeStatusTone } from "@/components/ui/status-badge";

export type ClassDeliveryMode = "in_person" | "google_meet" | "zoom" | "hybrid";

export const CLASS_DELIVERY_OPTIONS: readonly {
  value: ClassDeliveryMode;
  label: string;
  shortLabel: string;
  hint: string;
}[] = [
  {
    value: "in_person",
    label: "In-person",
    shortLabel: "In-person",
    hint: "Studio or gym floor session",
  },
  {
    value: "google_meet",
    label: "Google Meet",
    shortLabel: "Google Meet",
    hint: "Online video class via meet.google.com",
  },
  {
    value: "zoom",
    label: "Zoom",
    shortLabel: "Zoom",
    hint: "Online video class via zoom.us",
  },
  {
    value: "hybrid",
    label: "Hybrid (Studio + Online)",
    shortLabel: "Hybrid",
    hint: "Attend in studio or join live via Google Meet / Zoom",
  },
];

export function normalizeDeliveryMode(mode?: string | null): ClassDeliveryMode {
  switch (mode) {
    case "google_meet":
    case "zoom":
    case "hybrid":
    case "in_person":
      return mode;
    default:
      return "in_person";
  }
}

export function getDeliveryLabel(mode?: string | null): string {
  const normalized = normalizeDeliveryMode(mode);
  return CLASS_DELIVERY_OPTIONS.find((opt) => opt.value === normalized)?.shortLabel ?? "In-person";
}

export function getDeliveryBadgeTone(mode?: string | null): ForgeStatusTone {
  switch (normalizeDeliveryMode(mode)) {
    case "google_meet":
    case "zoom":
      return "active";
    case "hybrid":
      return "scheduled";
    default:
      return "neutral";
  }
}

export function getJoinButtonLabel(mode?: string | null): string {
  switch (normalizeDeliveryMode(mode)) {
    case "google_meet":
      return "Join Google Meet";
    case "zoom":
      return "Join Zoom";
    default:
      return "Join Online Session";
  }
}

export function requiresMeetingUrl(mode?: string | null): boolean {
  const normalized = normalizeDeliveryMode(mode);
  return normalized === "google_meet" || normalized === "zoom" || normalized === "hybrid";
}

export function allowsStudioLocation(mode?: string | null): boolean {
  const normalized = normalizeDeliveryMode(mode);
  return normalized === "in_person" || normalized === "hybrid";
}
