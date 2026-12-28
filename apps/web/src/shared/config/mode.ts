/**
 * True in the demo, false in the live app. The build replaces every call with `true` or `false` (next.config.ts), so
 * neither app holds the other's code. Call it directly in the condition that picks a demo-only component or function:
 * webpack leaves the other side out only then.
 */
export function isDemoMode(): boolean {
  return process.env.NEXT_PUBLIC_FORGE_MODE === "demo";
}

/** A name in this browser's storage. The demo has its own, so it never reads or changes what the live app keeps. */
export function storageName(name: string): string {
  return isDemoMode() ? `forge-demo-${name}` : `forge-${name}`;
}
