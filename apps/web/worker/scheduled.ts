// The five-minute timer (wrangler.jsonc "triggers"): sends due messages and fetches door punches through the BFF inside
// this Worker, never over the network. Server mode only; with the .NET back end, Forge.Worker runs the same jobs.
import type { EdgeHandler } from "./edge-proxy";

export interface ScheduledEnv {
  FORGE_APP_SECRET?: string;
}

const JOBS_URL = "https://forge.internal/api/internal/jobs";

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

/** The header server/api/job-signature.ts accepts. */
export async function signJobRequest(appSecret: string, seconds: number): Promise<string> {
  const raw = Uint8Array.from(atob(appSecret.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`forge-jobs:${seconds}`));
  return `${seconds}.${base64url(new Uint8Array(signed))}`;
}

/** Throws when the run fails, so Cloudflare lists it as a failed run. */
export async function runSchedule<E extends ScheduledEnv>(next: EdgeHandler<E>, env: E, ctx: unknown): Promise<void> {
  if (!env.FORGE_APP_SECRET) throw new Error("FORGE_APP_SECRET is not set, so scheduled jobs cannot run.");
  const header = await signJobRequest(env.FORGE_APP_SECRET, Math.floor(Date.now() / 1000));
  const response = await next.fetch(
    new Request(JOBS_URL, { method: "POST", headers: { "x-forge-jobs": header } }),
    env,
    ctx,
  );
  const body = await response.text();
  if (!response.ok) throw new Error(`Scheduled jobs answered ${response.status}.`);
  console.log(`Forge scheduled jobs ${body}`);
}
