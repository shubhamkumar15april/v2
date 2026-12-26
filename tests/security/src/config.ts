import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Suite configuration, all from the environment so the same tests run against a local server, the .NET front door or
 * a staging host. Credentials are optional: without them the authenticated checks are skipped, never faked.
 */
export const config = {
  baseUrl: (process.env.FORGE_SECURITY_BASE_URL ?? "http://127.0.0.1:3005").replace(/\/+$/, ""),
  email: process.env.FORGE_SECURITY_EMAIL ?? "",
  password: process.env.FORGE_SECURITY_PASSWORD ?? "",
  /** Brute-force checks lock the caller's IP out of sign-in for a minute; set to "false" against shared hosts. */
  bruteForce: (process.env.FORGE_SECURITY_BRUTE_FORCE ?? "true") !== "false",
  /**
   * Which backend answers /api/v1: "bff" (Next.js, default) or "dotnet" (the .NET front door). Operations marked
   * `x-forge-backend: dotnet` exist only in .NET; the BFF answers 404 for them.
   */
  backend: process.env.FORGE_SECURITY_BACKEND === "dotnet" ? "dotnet" : "bff",
};

export const hasCredentials = Boolean(config.email && config.password);
export const isHttps = config.baseUrl.startsWith("https://");
export const origin = new URL(config.baseUrl).origin;

/** Reason used to skip authenticated checks when no account is configured. */
export const needsCredentials = hasCredentials ? false : "set FORGE_SECURITY_EMAIL and FORGE_SECURITY_PASSWORD";

const contractPath = fileURLToPath(new URL("../../../packages/api-contract/openapi.json", import.meta.url));

export interface Contract {
  paths: Record<
    string,
    Record<string, { operationId?: string; "x-forge-backend"?: string; "x-forge-exposure"?: string }>
  >;
}

export const contract = JSON.parse(readFileSync(contractPath, "utf8")) as Contract;
