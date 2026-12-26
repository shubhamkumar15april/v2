/**
 * Run configuration from k6 environment variables (`-e NAME=value`, set by scripts/run-k6.mjs from the shell).
 * Budgets are the proposed p95 targets of docs/product/spec.md section A10.2 (OV-06); tighten them here once approved.
 */
export interface PerfUser {
  email: string;
  password: string;
}

const env = (name: string, fallback = "") => (__ENV[name] ?? fallback).trim();

export const BASE_URL = env("FORGE_PERF_BASE_URL", "http://127.0.0.1:3005").replace(/\/+$/, "");
/**
 * The origin and Host the server should see. They differ from BASE_URL only when k6 runs in Docker Desktop and
 * reaches a loopback server as host.docker.internal: scripts/run-k6.mjs then passes the original loopback values,
 * which the server's same-origin (CSRF) check accepts.
 */
export const ORIGIN = env("FORGE_PERF_ORIGIN") || BASE_URL.replace(/^(https?:\/\/[^/]+).*$/, "$1");
const HOST_HEADER = env("FORGE_PERF_HOST_HEADER");

/** Headers every request sends. */
export const BASE_HEADERS: Record<string, string> = HOST_HEADER ? { Host: HOST_HEADER } : {};

/** One account (FORGE_PERF_EMAIL/PASSWORD) or several as JSON (FORGE_PERF_USERS='[{"email":..,"password":..}]'). */
export const USERS: PerfUser[] = env("FORGE_PERF_USERS")
  ? (JSON.parse(env("FORGE_PERF_USERS")) as PerfUser[])
  : env("FORGE_PERF_EMAIL")
    ? [{ email: env("FORGE_PERF_EMAIL"), password: env("FORGE_PERF_PASSWORD") }]
    : [];

/**
 * Signed-in sessions opened in setup() and shared round-robin by the virtual users. The app allows 180 reads a
 * minute per session and 10 sign-ins a minute per address, so capacity runs need several sessions (and accounts).
 */
export const SESSIONS_PER_USER = Number(env("FORGE_PERF_SESSIONS_PER_USER", "4"));

/** Peak virtual users for load; stress and spike scale from it. */
export const VUS = Number(env("FORGE_PERF_VUS", "20"));
export const SOAK_DURATION = env("FORGE_PERF_SOAK_DURATION", "30m");

/** Requests a second that the `mixed` scenario sends with one API key whose limit is 60 a minute; 0 leaves them out. */
export const FLOOD_RATE = Number(env("FORGE_PERF_FLOOD_RATE", "40"));

/** Member search terms: short fragments like a desk user types (names, phone digits, member codes). */
export const SEARCH_TERMS = env("FORGE_PERF_SEARCH_TERMS", "a,an,ra,sh,ku,98,M0").split(",");

/** Response-time budgets (ms) per endpoint tag. */
export const BUDGETS = {
  health: { p95: 200 },
  memberSearch: { p95: 300 },
  overview: { p95: 500 },
  /** Every other read: list screens and detail reads. Not in A10.2; a working budget until the owner sets one. */
  read: { p95: 800, p99: 2000 },
} as const;
