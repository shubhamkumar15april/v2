export type ForgeOperatingMode = "demo" | "server";

export function getForgeMode(): ForgeOperatingMode {
  const raw = process.env.NEXT_PUBLIC_FORGE_MODE?.trim().toLowerCase();
  return raw === "demo" ? "demo" : "server";
}

export function isDemoMode(): boolean {
  return getForgeMode() === "demo";
}
